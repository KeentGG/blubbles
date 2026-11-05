// Seeded blubs: turn any stable id into blub options. This only decides what to draw,
// so it runs anywhere and every surface draws the same blub for the same seed.
import { normalizeAccessories } from './sdk/accessories.js';
import type { Accessory } from './sdk/accessories.js';
import { COLOR_BY_ID } from './catalog/colors.js';
import { DEFAULT_PALETTE, PALETTES, PALETTE_BY_ID } from './catalog/palettes.js';
import { requireColor, requireFace, requireShape, suggestion, list, quote, colorHex } from './resolve.js';
import type { Color, Face, Finish, Shape } from './sdk/commands.js';

type Pool<T> = T | readonly T[];

/** Narrows what a seed can pick. A field left out uses the recipe's default list. */
export interface SeedPools {
  /** Which recipe to draw with. Default 1. Store this with the seed to pin the look. */
  recipe?: number;
  /** Palette to pick colours from. Default `'gumdrop'`. Ignored when `colors` is given. */
  palette?: string;
  /** One shape, a list to pick from, or `[]` to leave it out of the result. */
  shapes?: Pool<Shape>;
  /** One face, a list to pick from, or `[]` to leave it out of the result. */
  faces?: Pool<Face>;
  /** One colour, a list, `[]` to leave it out, or `'any'` for a random hex. Drawn exactly. */
  colors?: Pool<Color> | 'any';
  /** One finish or a list. Default `'clay'`. */
  finishes?: Pool<Finish>;
  /** What it may wear. `[]` wears nothing. */
  accessories?: Pool<Accessory>;
  /** Chance of wearing something in each slot, 0 to 1. Default 0.3. */
  accessoryChance?: number;
  /** Small seeded differences in tint and light. Default true. */
  vary?: boolean;
}

/** Plain options for `createBlub` or `renderBlubSVG`, plus how they were made. */
export interface SeededBlub {
  shape?: Shape;
  face?: Face;
  color?: Color;
  /** The named colour behind `color`, when it came from a name. */
  colorName?: string;
  finish: Finish;
  accessories: Accessory[];
  clay?: { light: { x: number; y: number } };
  recipe: number;
}

interface Recipe {
  shapes: readonly Shape[];
  faces: readonly Face[];
  slots: readonly (readonly [string, readonly Accessory[]])[];
  accessoryChance: number;
  /** Percent mixed toward warm (positive) or cool (negative). */
  tints: readonly number[];
  lights: readonly { x: number; y: number }[];
}

// A recipe's lists are frozen once released: a stored seed must keep drawing the same
// blub. New options go in a new recipe. They are written out here, not read from the
// catalog, so growing the catalog cannot move a seed.
const RECIPES: Record<number, Recipe> = {
  1: {
    shapes: ['circle', 'pebble', 'squircle', 'capsule', 'triangle', 'hexagon', 'cloud', 'droplet'],
    // No angry, sad or scared: a default avatar is a face someone keeps. Pass `faces` to
    // allow them.
    faces: [
      'neutral', 'attentive', 'surprised', 'excited', 'happy', 'laughing', 'suspicious',
      'confused', 'curious', 'proud', 'shy', 'unimpressed', 'sleepy',
    ],
    slots: [
      ['head', ['hat']],
      ['neck', ['tie', 'bowtie']],
      ['lip', ['mustache']],
    ],
    accessoryChance: 0.3,
    tints: [-9, -6, -3, 0, 3, 6, 9],
    lights: [
      { x: -0.32, y: -0.4 },
      { x: -0.18, y: -0.46 },
      { x: -0.44, y: -0.3 },
      { x: -0.38, y: -0.48 },
      { x: -0.24, y: -0.34 },
      { x: -0.46, y: -0.42 },
    ],
  },
};

const WARM = [255, 154, 60];
const COOL = [60, 125, 255];

/** FNV-1a with a murmur finish, over UTF-16 code units. Integer maths only, so every
 * engine agrees. Not a security hash. */
function hash32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

/**
 * Picks the option with the highest score for this seed. Each option scores alone, so
 * list order never matters, and adding an option moves only the seeds it now wins.
 */
function pick<T extends string | number>(recipe: number, field: string, options: readonly T[], seed: string): T {
  let best = options[0];
  let bestScore = -1;
  for (const option of options) {
    const score = hash32(`${recipe}|${field}|${option}|${seed}`);
    if (score > bestScore || (score === bestScore && String(option) < String(best))) {
      best = option;
      bestScore = score;
    }
  }
  return best;
}

/** `hex` mixed `percent` toward warm or cool, in whole numbers. */
function tinted(hex: string, percent: number): string {
  if (percent === 0) return hex;
  const target = percent > 0 ? WARM : COOL;
  const amount = Math.abs(percent);
  const value = parseInt(hex.slice(1), 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  const mixed = channels.map((channel, i) => Math.floor((channel * (100 - amount) + target[i] * amount + 50) / 100));
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

function poolOf<T>(value: Pool<T> | undefined, fallback: readonly T[], check: (item: T) => T): readonly T[] {
  if (value === undefined) return fallback;
  const items = (Array.isArray(value) ? value : [value]) as readonly T[];
  return [...new Set(items.map(check))];
}

function requireFinishName(value: Finish): Finish {
  if (value === 'clay' || value === 'flat') return value;
  throw new TypeError(`Unknown finish ${quote(value)}. Valid finishes: "clay", "flat".`);
}

interface Plan {
  id: number;
  recipe: Recipe;
  shapes: readonly Shape[];
  faces: readonly Face[];
  /** Colour names or hexes, or null for a random hex. */
  colors: readonly string[] | null;
  fromPalette: boolean;
  finishes: readonly Finish[];
  slots: readonly (readonly [string, readonly Accessory[]])[];
  threshold: number;
  vary: boolean;
}

function makePlan(pools: SeedPools = {}): Plan {
  const id = pools.recipe ?? 1;
  const recipe = RECIPES[id];
  if (!recipe) {
    throw new TypeError(`Unknown recipe ${quote(id)}. Valid recipes: ${list(Object.keys(RECIPES))}.`);
  }
  const paletteId = pools.palette ?? DEFAULT_PALETTE;
  const palette = PALETTE_BY_ID.get(paletteId);
  if (!palette) {
    const ids = PALETTES.map((item) => item.id);
    throw new TypeError(`Unknown palette ${quote(paletteId)}.${suggestion(paletteId, ids)} Valid palettes: ${list(ids)}.`);
  }
  const chance = pools.accessoryChance ?? recipe.accessoryChance;
  if (typeof chance !== 'number' || !(chance >= 0 && chance <= 1)) {
    throw new TypeError('accessoryChance must be a number from 0 to 1.');
  }
  const allowed = poolOf<Accessory>(pools.accessories, recipe.slots.flatMap(([, items]) => items), (item) => {
    normalizeAccessories([item]);
    return item;
  });
  const anyColor = pools.colors === 'any';
  return {
    id,
    recipe,
    shapes: poolOf<Shape>(pools.shapes, recipe.shapes, (item) => requireShape(item) as Shape),
    faces: poolOf<Face>(pools.faces, recipe.faces, (item) => requireFace(item) as Face),
    colors: anyColor
      ? null
      : poolOf<string>(pools.colors as Pool<string> | undefined, palette.colors, requireColor),
    fromPalette: pools.colors === undefined,
    finishes: poolOf<Finish>(pools.finishes, ['clay'], requireFinishName),
    slots: recipe.slots.map(([slot, items]) => [slot, items.filter((item) => allowed.includes(item))] as const),
    threshold: Math.floor(chance * 2 ** 32),
    vary: pools.vary ?? true,
  };
}

function seedText(seed: unknown): string {
  if (typeof seed === 'number' && Number.isFinite(seed)) return String(seed);
  if (typeof seed === 'string' && seed !== '') return seed;
  // An empty seed is nearly always a missing id, and would give everyone one blub.
  throw new TypeError(`Seed must be a non-empty string or a number, got ${JSON.stringify(seed)}.`);
}

function draw(rawSeed: unknown, plan: Plan): SeededBlub {
  const seed = seedText(rawSeed);
  const { id, recipe } = plan;
  const finish = pick(id, 'finish', plan.finishes, seed);
  const out: SeededBlub = { finish, accessories: [], recipe: id };
  if (plan.shapes.length) out.shape = pick(id, 'shape', plan.shapes, seed);
  if (plan.faces.length) out.face = pick(id, 'face', plan.faces, seed);

  if (plan.colors === null) {
    out.color = `#${(hash32(`${id}|hex|${seed}`) & 0xffffff).toString(16).padStart(6, '0')}`;
  } else if (plan.colors.length) {
    const color = pick(id, 'color', plan.colors, seed);
    const named = COLOR_BY_ID.has(color);
    if (named) out.colorName = color;
    out.color = (plan.fromPalette && plan.vary
      ? tinted(colorHex(color), pick(id, 'tint', recipe.tints, seed))
      : color) as Color;
  }

  for (const [slot, items] of plan.slots) {
    if (!items.length || hash32(`${id}|wear|${slot}|${seed}`) >= plan.threshold) continue;
    out.accessories.push(pick(id, `wear-${slot}`, items, seed));
  }

  if (plan.vary && finish === 'clay') {
    const index = pick(id, 'light', recipe.lights.map((_, i) => i), seed);
    out.clay = { light: { ...recipe.lights[index] } };
  }
  return out;
}

/**
 * Options for the blub this seed draws. The same seed and pools give the same blub on
 * every device, forever. Use an opaque id, because a seed can end up in a URL.
 *
 * `createBlub('#a', blubFromSeed('user-42'))`
 */
export function blubFromSeed(seed: string | number, pools?: SeedPools): SeededBlub {
  return draw(seed, makePlan(pools));
}

/** `blubFromSeed` for many seeds. Each result equals the single call for that seed. */
export function blubsFromSeeds(seeds: readonly (string | number)[], pools?: SeedPools): SeededBlub[] {
  const plan = makePlan(pools);
  return seeds.map((seed) => draw(seed, plan));
}
