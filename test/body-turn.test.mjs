// 3D body turn: rest identity, depth-off parity, turn strength rising across the
// slider, full-spin finiteness, frame purity and a slow yaw sweep that must not pop.
import test from 'node:test';
import assert from 'node:assert/strict';
import { turnRadii } from '../dist/geometry/turn.js';
import { createBlubModel } from '../dist/internal/model.js';
import { createBlubCore } from '../dist/sdk/core.js';
import {
  BlubEngine,
  EXPRESSION_BY_ID,
  SHAPES,
  SHAPE_BY_ID,
} from '../dist/engine/index.js';

const REST = { yaw: 0, pitch: 0, roll: 0 };

const engine = (depth, t = 0.9) => {
  const blub = new BlubEngine(
    100,
    'play',
    SHAPE_BY_ID.get('triangle').radii,
    EXPRESSION_BY_ID.get('happy'),
  );
  blub.setLook({ yaw: 11, pitch: -7, mix: 1, spin: 0, wander: 1 }, 0);
  blub.setAccessories([{ id: 'hat', color: null }, { id: 'tie', color: null }], 0, true);
  if (depth !== undefined) blub.setDepth(depth);
  return blub.sample(t);
};

test('a zero gaze returns the input radii, rest rotation included', () => {
  for (const shape of SHAPES) {
    for (const rot of [0, 0.7, -2.1]) {
      const out = turnRadii(shape.radii, REST, 0.6, undefined, rot);
      for (let i = 0; i < shape.radii.length; i++) {
        assert.ok(
          Math.abs(out[i] - shape.radii[i]) <= 1e-9,
          `${shape.id} rot ${rot} bin ${i}: ${out[i]} vs ${shape.radii[i]}`,
        );
      }
    }
  }
});

test('the rest rotation is radians and shifts the output bins by its angle', () => {
  const gaze = { yaw: 30, pitch: 10, roll: 0 };
  // rasterizeSilhouette rotates the flat point at index i to angle theta_i + rot,
  // so a pi/2 rest rotation is the same turn as 90 more degrees of roll, sampled
  // 16 bins (64 / 4) further around the circle.
  for (const id of ['triangle', 'cloud']) {
    const shape = SHAPE_BY_ID.get(id);
    const turned = turnRadii(shape.radii, gaze, 0.6, undefined, Math.PI / 2);
    const rolled = turnRadii(shape.radii, { ...gaze, roll: 90 }, 0.6);
    for (let i = 0; i < 64; i++) {
      assert.ok(
        Math.abs(turned[i] - rolled[(i + 16) % 64]) <= 1e-6,
        `${id} bin ${i}: ${turned[i]} vs ${rolled[(i + 16) % 64]}`,
      );
    }
  }
});

test('depth 0 leaves the whole sample byte-identical', () => {
  assert.equal(JSON.stringify(engine(0)), JSON.stringify(engine(undefined)));
});

test('set depth turns the body live, returns to the flat frame at 0, and validates', () => {
  const model = createBlubModel({ shape: 'triangle', face: 'happy', color: 'blue' });
  model.look({ yaw: 11, pitch: -7 }, 0);
  const core = createBlubCore(model, { status: 'idle' });
  const flat = JSON.stringify(model.sample(0.9));
  core.set({ depth: 0.6 });
  assert.notEqual(JSON.stringify(model.sample(0.9)), flat);
  core.set({ depth: 0 });
  assert.equal(JSON.stringify(model.sample(0.9)), flat);
  for (const bad of [-0.1, Number.NaN, Infinity, '0.6']) {
    assert.throws(
      () => core.set({ depth: bad }),
      /depth must be a finite, non-negative number/,
      `depth ${String(bad)} should be rejected`,
    );
  }
});

test('turned radii stay finite and positive across a full 360 yaw', () => {
  for (const shape of SHAPES) {
    for (let yaw = -180; yaw <= 180; yaw += 5) {
      for (const pitch of [-13, 0, 13]) {
        const out = turnRadii(shape.radii, { yaw, pitch, roll: 0 }, 0.6);
        assert.equal(out.length, 64);
        for (let i = 0; i < out.length; i++) {
          assert.ok(
            Number.isFinite(out[i]) && out[i] > 0,
            `${shape.id} yaw ${yaw} pitch ${pitch} bin ${i}: ${out[i]}`,
          );
        }
      }
    }
  }
});

test('a frame is a pure function of t', () => {
  const blub = new BlubEngine(
    100,
    'play',
    SHAPE_BY_ID.get('cloud').radii,
    EXPRESSION_BY_ID.get('happy'),
  );
  blub.setLook({ yaw: -9, pitch: 5, mix: 1, spin: 0, wander: 1 }, 0);
  blub.setDepth(0.6);
  const first = JSON.stringify(blub.sample(1.7));
  blub.sample(0.2);
  blub.sample(2.9);
  assert.equal(JSON.stringify(blub.sample(1.7)), first);
});

test('a slow yaw sweep has no large jump between adjacent frames', () => {
  const step = 0.25;
  for (const shape of SHAPES) {
    let previous = turnRadii(shape.radii, { yaw: -60, pitch: 0, roll: 0 }, 0.6);
    for (let yaw = -60 + step; yaw <= 60 + 1e-9; yaw += step) {
      const current = turnRadii(shape.radii, { yaw, pitch: 0, roll: 0 }, 0.6);
      for (let i = 0; i < current.length; i++) {
        assert.ok(
          Math.abs(current[i] - previous[i]) < 0.01,
          `${shape.id} bin ${i} at yaw ${yaw}: ${current[i]} vs ${previous[i]}`,
        );
      }
      previous = current;
    }
  }
});

test('depth is turn strength: the outline change rises strictly across the slider', () => {
  const depths = [0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 1];
  const gaze = { yaw: 16, pitch: 13, roll: 0 };
  for (const id of ['triangle', 'cloud']) {
    const shape = SHAPE_BY_ID.get(id);
    const changes = depths.map((depth) => {
      const out = turnRadii(shape.radii, gaze, depth);
      let max = 0;
      for (let i = 0; i < out.length; i++) {
        max = Math.max(max, Math.abs(out[i] - shape.radii[i]));
      }
      return max;
    });
    for (let i = 1; i < changes.length; i++) {
      assert.ok(
        changes[i] > changes[i - 1],
        `${id}: depth ${depths[i]} changes the outline by ${changes[i]}, ` +
          `not more than depth ${depths[i - 1]} (${changes[i - 1]})`,
      );
    }
    assert.ok(
      changes[0] < 0.25 * changes[changes.length - 1],
      `${id}: depth 0.05 changes the outline by ${changes[0]}, ` +
        `not under a quarter of depth 1 (${changes[changes.length - 1]})`,
    );
  }
});
