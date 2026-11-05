// Shared catalog + URL-state helpers for the studio.
// The name maps live in src/names.ts so the browser library and the studio agree.
import { SHAPES as ENGINE_SHAPES, COLORS as ENGINE_COLORS, EXPRESSIONS, STATES } from './dist/engine/index.js';
import {
  SHAPE_LABEL, COLOR_LABEL, FACE_LABEL, MOVE_LABEL,
} from './dist/names.js';
import { colorHex, shapeId, faceId, colorId } from './dist/resolve.js';
import { blubFromSeed } from './dist/seed.js';
import { PALETTES, PALETTE_BY_ID, DEFAULT_PALETTE } from './dist/catalog/palettes.js';

export {
  SHAPE_LABEL, COLOR_LABEL, FACE_LABEL, MOVE_LABEL,
  colorHex, shapeId, faceId, colorId,
};


export const DEFAULTS = {
  shape: 'circle',
  face: 'neutral',
  color: 'blue',
  finish: 'clay',
  depth: 0.05,
};

const HEX = /^[0-9a-f]{6}$/i;
export const wearOptions = [
  { id: 'hat', label: 'Hat', slot: 'head' },
  { id: 'tie', label: 'Tie', slot: 'neck' },
  { id: 'bowtie', label: 'Bow tie', slot: 'neck' },
  { id: 'mustache', label: 'Mustache', slot: 'lip' },
];

/** Keeps known names, at most one per slot, from "hat,tie" or an array. */
export function parseWear(raw) {
  const names = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
  const bySlot = new Map();
  for (const name of names) {
    const option = wearOptions.find((o) => o.id === name);
    if (option) bySlot.set(option.slot, option.id);
  }
  return [...bySlot.values()];
}

const slotOf = (id) => wearOptions.find((o) => o.id === id)?.slot;
const parseHex = (raw) => (HEX.test(raw ?? '') ? `#${raw.toLowerCase()}` : null);

/** Colours per slot, from "hat:c8324a,mustache:6b4226". */
function parseTones(raw) {
  const tones = {};
  for (const entry of String(raw ?? '').split(',')) {
    const [id, hex] = entry.split(':');
    const slot = slotOf(id);
    const value = parseHex(hex);
    if (slot && value) tones[slot] = value;
  }
  return tones;
}

/**
 * The worn list with each item's colour. A shared colour covers everything except a
 * mustache, which always keeps its own. Null means the item's default.
 */
export function wearColors({ wear = [], unify = false, tone = null, tones = {} }) {
  return wear.map((id) => {
    const slot = slotOf(id);
    return { id, color: (unify && slot !== 'lip' ? tone : tones[slot]) ?? null };
  });
}

/** The palette a colour belongs to, or the default for a hex or an unlisted colour. */
export const paletteOf = (color) => PALETTES.find((p) => p.colors.includes(color))?.id ?? DEFAULT_PALETTE;

/** The Studio's settings for a seed. Same call as the SDK, so it draws the same blub. */
export function seedConfig(seed, palette = DEFAULT_PALETTE) {
  const blub = blubFromSeed(seed, { palette });
  return {
    seed,
    palette,
    shape: blub.shape,
    face: blub.face,
    color: blub.color,
    colorName: blub.colorName,
    finish: blub.finish,
    wear: blub.accessories,
    light: blub.clay?.light ?? null,
    unify: false,
    tone: null,
    tones: {},
  };
}

/** "x,y" as a light position, or null. */
function parseLight(raw) {
  const [x, y] = String(raw ?? '').split(',').map((part) => (part === '' ? NaN : Number(part)));
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** The 3D turn slider's 0..1 range; anything else falls back to the default. */
function parseDepth(raw) {
  if (raw === null || raw === '') return DEFAULTS.depth;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : DEFAULTS.depth;
}

export function parseConfig(search = '') {
  const q = new URLSearchParams(search);
  const seed = q.get('seed');
  const named = PALETTE_BY_ID.has(q.get('palette')) ? q.get('palette') : null;
  if (seed) return { ...seedConfig(seed, named ?? DEFAULT_PALETTE), depth: parseDepth(q.get('depth')) };
  const shape = shapeId(q.get('shape')) ?? DEFAULTS.shape;
  const face = faceId(q.get('face')) ?? DEFAULTS.face;
  const raw = q.get('color') ?? '';
  let color = DEFAULTS.color;
  if (/^#[0-9a-f]{6}$/i.test(raw)) color = raw.toLowerCase();
  else if (HEX.test(raw)) color = `#${raw.toLowerCase()}`;
  else color = colorId(raw) ?? DEFAULTS.color;
  return {
    shape,
    face,
    color,
    finish: q.get('finish') === 'flat' ? 'flat' : 'clay',
    depth: parseDepth(q.get('depth')),
    wear: parseWear(q.get('wear')),
    // "tone" is the shared colour: a hex, or "auto" for shared with no colour picked.
    unify: q.get('tone') === 'auto' || parseHex(q.get('tone')) !== null,
    tone: parseHex(q.get('tone')),
    tones: parseTones(q.get('tones')),
    light: parseLight(q.get('light')),
    seed: null,
    colorName: null,
    palette: named ?? paletteOf(color),
  };
}

export function configQuery({ shape, face, color, finish, wear = [], unify = false, tone = null, tones = {}, seed = null, palette = DEFAULT_PALETTE, light = null, depth = DEFAULTS.depth }) {
  const p = new URLSearchParams();
  // A seed is the whole blub, so the link stays short.
  if (seed) {
    p.set('seed', seed);
    if (palette !== DEFAULT_PALETTE) p.set('palette', palette);
    if (depth !== DEFAULTS.depth) p.set('depth', String(depth));
    return `?${p}`;
  }
  if (shape !== DEFAULTS.shape) p.set('shape', shape);
  if (face !== DEFAULTS.face) p.set('face', face);
  if (color !== DEFAULTS.color) p.set('color', color.startsWith('#') ? color.slice(1) : color);
  if (finish === 'flat') p.set('finish', 'flat');
  if (depth !== DEFAULTS.depth) p.set('depth', String(depth));
  if (wear.length) p.set('wear', wear.join(','));
  if (wear.length && unify) p.set('tone', tone ? tone.slice(1) : 'auto');
  const own = wearColors({ wear, unify, tone, tones })
    .filter(({ id, color: hex }) => hex && (!unify || slotOf(id) === 'lip'))
    .map(({ id, color: hex }) => `${id}:${hex.slice(1)}`);
  if (own.length) p.set('tones', own.join(','));
  if (light) p.set('light', `${light.x},${light.y}`);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const shapeOptions = ENGINE_SHAPES.map((s) => ({
  id: s.id,
  label: SHAPE_LABEL[s.id],
  radii: s.radii,
}));
export const colorOptions = ENGINE_COLORS.map((c) => ({
  id: c.id,
  label: COLOR_LABEL[c.id],
  hex: c.hex,
}));
export const paletteOptions = PALETTES.map((p) => ({ id: p.id, label: p.label, colors: p.colors }));
export const faceOptions = EXPRESSIONS.map((e) => ({
  id: e.id,
  label: FACE_LABEL[e.id],
}));
export const moveOptions = STATES.map((s) => ({
  id: s.id,
  label: MOVE_LABEL[s.id] ?? s.id,
  morph: s.morph,
  duration: s.minDuration ?? s.duration,
}));

export const durationOf = (id) => {
  const maxMorph = Math.max(...STATES.map((s) => s.morph));
  const st = STATES.find((s) => s.id === id);
  return Math.max(maxMorph, st?.minDuration ?? st?.duration ?? 2);
};

/** A short random seed for Surprise me. */
export const randomSeed = () => Math.floor(Math.random() * 36 ** 8).toString(36).padStart(8, '0');
