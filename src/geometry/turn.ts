// 3D body turn: the flat 64-radius outline becomes a puffy pillow of rings at
// different depths, rotated by the same gaze basis as the eyes and projected
// orthographically back onto 64 radii. The flat pipeline is untouched.
import { sampleRadiiAt } from './silhouette.js';
import { TAU } from '../math/index.js';
import type { Gaze } from '../types.js';

export type Vec3 = [number, number, number];

/** The 64 outline directions, matching rasterizeSilhouette's index -> angle. */
const POINTS = 64;
const ANGLES = new Float64Array(POINTS);
const COS = new Float64Array(POINTS);
const SIN = new Float64Array(POINTS);
for (let i = 0; i < POINTS; i++) {
  const angle = (i / POINTS) * TAU;
  ANGLES[i] = angle;
  COS[i] = Math.cos(angle);
  SIN[i] = Math.sin(angle);
}

/**
 * The pillow's thickness, fixed in body units. The slider changes how far the
 * body turns, not how deep the pillow is.
 */
export const BODY_THICKNESS = 0.6;

/**
 * Nine rings, including the equator, so a zero gaze projects back onto exactly
 * the flat outline. Ring z runs from -BODY_THICKNESS/2 to +BODY_THICKNESS/2.
 */
const RINGS = 9;
const RING_U = new Float64Array(RINGS);
const RING_SCALE = new Float64Array(RINGS);
for (let k = 0; k < RINGS; k++) {
  const u = -1 + (2 * k) / (RINGS - 1);
  RING_U[k] = u;
  // A rounded, pillow-like profile: widest at the equator, a point at each pole.
  RING_SCALE[k] = Math.sqrt(Math.max(0, 1 - u * u));
}

/**
 * The body turns more than the eyes: a pointer look only reaches 16 degrees,
 * which barely shows the turn. Yaw and pitch are gained for the body only.
 */
export const BODY_TURN_GAIN = 1.6;

const deg2rad = (degrees: number): number => (degrees * Math.PI) / 180;

/** Rotate a pair of 3D vectors by `angle` in their own plane. */
export function rotateVec3(a: Vec3, b: Vec3, angle: number): [Vec3, Vec3] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [
    [a[0] * cos + b[0] * sin, a[1] * cos + b[1] * sin, a[2] * cos + b[2] * sin],
    [b[0] * cos - a[0] * sin, b[1] * cos - a[1] * sin, b[2] * cos - a[2] * sin],
  ];
}

/**
 * The gaze rotation shared by the eyes and the body: yaw, then pitch, then roll,
 * with the same signs as `eyeBasis`. Returns the images of +z, +x and +y.
 */
export function gazeBasis(gaze: Gaze): [Vec3, Vec3, Vec3] {
  let forward: Vec3 = [0, 0, 1];
  let right: Vec3 = [1, 0, 0];
  let up: Vec3 = [0, 1, 0];
  [forward, right] = rotateVec3(forward, right, deg2rad(gaze.yaw));
  [up, forward] = rotateVec3(up, forward, deg2rad(gaze.pitch));
  [right, up] = rotateVec3(right, up, deg2rad(gaze.roll));
  return [forward, right, up];
}

/**
 * Flat outline points for one radii table, cached per array. Stable shapes and
 * settled morphs reuse the entry; a morphing shape hands in a new array each
 * frame, so the cache can never serve a stale outline for it.
 */
const outlines = new WeakMap<number[], Float64Array>();

function outlineOf(radii: number[]): Float64Array {
  let outline = outlines.get(radii);
  if (outline) return outline;
  outline = new Float64Array(POINTS * 2);
  for (let i = 0; i < POINTS; i++) {
    const radius = radii[i] ?? 1;
    outline[i * 2] = radius * COS[i];
    outline[i * 2 + 1] = radius * SIN[i];
  }
  outlines.set(radii, outline);
  return outline;
}

// Scratch buffers: a turn is synchronous, so one set is enough and a frame
// allocates no arrays beyond the radii the caller passes in.
const projected = new Float64Array(RINGS * POINTS * 2);
const signs = new Float64Array((RINGS - 1) * POINTS * 2);
const edges = new Float64Array((RINGS - 1) * POINTS * 3 * 4);
const baseline = new Float64Array(POINTS);
const smoothed = new Float64Array(POINTS);

/** Signed area of a projected triangle; its sign says which way it faces. */
function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/** One triangle of the projected mesh faces the other way across this boundary. */
function flips(first: number, second: number): boolean {
  return (first > 0) !== (second > 0);
}

/**
 * Turn a flat 64-radius silhouette into its 3D outline at one gaze, orthographic
 * and flat again. `depth` is the turn strength, not the thickness: at
 * BODY_THICKNESS it turns as far as the gaze allows, and the pillow keeps its
 * fixed BODY_THICKNESS whatever the slider says. `rot` is the silhouette's rest
 * rotation in radians, folded in so the result stays in the frame
 * rasterizeSilhouette expects. With no yaw, pitch or roll the result is the
 * input radii, so switching the turn on never pops the shape.
 */
export function turnRadii(
  radii: number[],
  gaze: Gaze,
  depth: number,
  out: number[] = [],
  rot = 0,
): number[] {
  // Outline change grows with the angle squared, so a linear gain would leave
  // the low end of the slider dead; the square root keeps it responsive from
  // the first pixels while still being a full turn at BODY_THICKNESS.
  const gain = BODY_TURN_GAIN * Math.sqrt(depth / BODY_THICKNESS);
  const yawDeg = gaze.yaw * gain;
  const pitchDeg = gaze.pitch * gain;
  // The rest rotation (radians) and roll (degrees) are both turns about the
  // body's own z axis, so they fold into one angle; the sampling bins get the
  // same offset back.
  const rollDeg = gaze.roll + (rot * 180) / Math.PI;
  const [forward, right, up] = gazeBasis({ yaw: yawDeg, pitch: pitchDeg, roll: rollDeg });

  // World = x * right + y * up + z * forward; orthographic projection drops z.
  const ax = right[0];
  const ay = right[1];
  const bx = up[0];
  const by = up[1];
  const fx = forward[0];
  const fy = forward[1];
  const half = BODY_THICKNESS * 0.5;
  const outline = outlineOf(radii);

  for (let k = 0; k < RINGS; k++) {
    const scale = RING_SCALE[k];
    const z = half * RING_U[k];
    const ox = z * fx;
    const oy = z * fy;
    const rx0 = scale * ax;
    const rx1 = scale * bx;
    const ry0 = scale * ay;
    const ry1 = scale * by;
    const at = k * POINTS * 2;
    for (let j = 0; j < POINTS; j++) {
      const x = outline[j * 2];
      const y = outline[j * 2 + 1];
      projected[at + j * 2] = rx0 * x + rx1 * y + ox;
      projected[at + j * 2 + 1] = ry0 * x + ry1 * y + oy;
    }
  }

  // A closed ring mesh of the pillow. The projected silhouette is exactly the
  // set of mesh edges whose two triangles face opposite ways after projection,
  // so it stays continuous through grazing angles where rings alone would tear.
  for (let k = 0; k < RINGS - 1; k++) {
    const band = k * POINTS * 2;
    for (let j = 0; j < POINTS; j++) {
      const jn = j === POINTS - 1 ? 0 : j + 1;
      const a = band + j * 2;
      const b = band + jn * 2;
      const c = a + POINTS * 2;
      const d = b + POINTS * 2;
      signs[band + j * 2] = orient(
        projected[a],
        projected[a + 1],
        projected[b],
        projected[b + 1],
        projected[d],
        projected[d + 1],
      );
      signs[band + j * 2 + 1] = orient(
        projected[a],
        projected[a + 1],
        projected[d],
        projected[d + 1],
        projected[c],
        projected[c + 1],
      );
    }
  }

  let edgeCount = 0;
  const addEdge = (from: number, to: number): void => {
    const at = edgeCount * 4;
    edges[at] = projected[from * 2];
    edges[at + 1] = projected[from * 2 + 1];
    edges[at + 2] = projected[to * 2];
    edges[at + 3] = projected[to * 2 + 1];
    edgeCount++;
  };
  for (let k = 0; k < RINGS - 1; k++) {
    const start = k * POINTS;
    const below = (k - 1) * POINTS;
    for (let j = 0; j < POINTS; j++) {
      const jn = j === POINTS - 1 ? 0 : j + 1;
      const jp = j === 0 ? POINTS - 1 : j - 1;
      const a = start + j;
      const b = start + jn;
      const c = a + POINTS;
      const d = b + POINTS;
      const t1 = signs[(start + j) * 2];
      const t2 = signs[(start + j) * 2 + 1];
      if (flips(t1, t2)) addEdge(a, d); // diagonal split of the quad
      if (flips(t2, signs[(start + jp) * 2])) addEdge(a, c); // radial edge
      if (k > 0 && flips(t1, signs[(below + j) * 2 + 1])) addEdge(a, b); // ring edge
    }
  }

  if (out.length !== POINTS) out.length = POINTS;
  const cosRot = Math.cos(rot);
  const sinRot = Math.sin(rot);
  for (let i = 0; i < POINTS; i++) {
    // Screen direction of output bin i, after the renderer's rest rotation.
    const ux = COS[i] * cosRot - SIN[i] * sinRot;
    const uy = COS[i] * sinRot + SIN[i] * cosRot;
    let best = 0;
    for (let e = 0; e < edgeCount; e++) {
      const at = e * 4;
      const px = edges[at];
      const py = edges[at + 1];
      const ex = edges[at + 2] - px;
      const ey = edges[at + 3] - py;
      const den = ux * ey - uy * ex;
      // Skip edges parallel to the ray; the tolerance keeps vertex hits in.
      if (den > 1e-12 || den < -1e-12) {
        const along = (px * uy - py * ux) / den;
        if (along >= -1e-9 && along <= 1 + 1e-9) {
          const reach = (px * ey - py * ex) / den;
          if (reach > best) best = reach;
        }
      }
    }
    out[i] = best > 0 ? best : (radii[i] ?? 1);
  }

  // A light binomial pass hides the 64-direction binning as the body turns. It
  // smooths only the change from the flat outline at this roll, so sharp
  // features (and the zero-yaw/pitch identity) survive untouched. The baseline
  // follows roll, not rot: rot is already compensated by the shifted bins.
  const rollRad = deg2rad(gaze.roll);
  for (let i = 0; i < POINTS; i++) {
    baseline[i] = sampleRadiiAt(radii, ANGLES[i] - rollRad);
    out[i] -= baseline[i];
  }
  for (let i = 0; i < POINTS; i++) {
    smoothed[i] =
      0.25 * out[(i + POINTS - 1) % POINTS] +
      0.5 * out[i] +
      0.25 * out[(i + 1) % POINTS];
  }
  for (let i = 0; i < POINTS; i++) out[i] = baseline[i] + smoothed[i];
  return out;
}
