// Seeded blubs: a stored seed must keep drawing the same blub.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { blubFromSeed, blubsFromSeeds, mixHex, renderBlubSVG, PALETTES } from '../dist/engine-entry.js';
import { COLORS } from '../dist/names.js';

const fixture = new URL('./seed-golden.json', import.meta.url);
const SEEDS = Array.from({ length: 200 }, (_, i) => (i % 2 ? `user-${i}` : `9f${(i * 2654435761 >>> 0).toString(16)}`));
const many = (count) => Array.from({ length: count }, (_, i) => `user-${i}`);

test('recipe 1 still draws what it drew', () => {
  const actual = PALETTES.flatMap(({ id }) => SEEDS.map((seed) => [seed, id, blubFromSeed(seed, { palette: id })]));
  if (process.env.UPDATE_SEED_GOLDEN) fs.writeFileSync(fixture, `${JSON.stringify(actual)}\n`);
  assert.deepEqual(actual, JSON.parse(fs.readFileSync(fixture, 'utf8')));
});

test('each palette has sixteen named colours and no name is shared', () => {
  const names = PALETTES.flatMap((palette) => palette.colors);
  assert.equal(names.length, 48);
  assert.equal(new Set(names).size, 48);
  for (const palette of PALETTES) assert.equal(palette.colors.length, 16);
  for (const name of names) assert.ok(COLORS[name], name);
});

test('a list draws the same in any order and with duplicates', () => {
  const faces = ['happy', 'sad', 'proud', 'shy'];
  for (const seed of many(100)) {
    const a = blubFromSeed(seed, { faces });
    assert.deepEqual(blubFromSeed(seed, { faces: [...faces].reverse() }), a);
    assert.deepEqual(blubFromSeed(seed, { faces: [...faces, 'happy'] }), a);
  }
});

test('changing one list leaves every other field alone', () => {
  for (const seed of many(200)) {
    const { face: _a, ...before } = blubFromSeed(seed);
    const { face: _b, ...after } = blubFromSeed(seed, { faces: ['happy', 'sad'] });
    assert.deepEqual(after, before);
  }
});

test('adding an option moves only the seeds it wins', () => {
  const colors = ['red', 'blue', 'green', 'amber', 'purple', 'pink', 'lime', 'sky', 'rose'];
  const seeds = many(5000);
  const moved = seeds.filter(
    (seed) => blubFromSeed(seed, { colors }).color !== blubFromSeed(seed, { colors: [...colors, 'coral'] }).color,
  );
  assert.ok(moved.every((seed) => blubFromSeed(seed, { colors: [...colors, 'coral'] }).color === 'coral'));
  assert.ok(moved.length < seeds.length * 0.13, `${moved.length} moved`);
});

test('a batch equals the single calls', () => {
  const seeds = many(50);
  const pools = { palette: 'kiln', accessoryChance: 0.8 };
  assert.deepEqual(blubsFromSeeds(seeds, pools), seeds.map((seed) => blubFromSeed(seed, pools)));
});

test('sequential ids spread evenly', () => {
  const seeds = many(16000);
  for (const [field, expected] of [['shape', 8], ['face', 13], ['colorName', 16]]) {
    const counts = new Map();
    for (const blub of blubsFromSeeds(seeds)) counts.set(blub[field], (counts.get(blub[field]) ?? 0) + 1);
    assert.equal(counts.size, expected, field);
    const mean = seeds.length / expected;
    for (const [value, count] of counts) assert.ok(Math.abs(count - mean) < mean * 0.15, `${field} ${value} ${count}`);
  }
});

test('accessories follow the chance and use one item per slot', () => {
  const blubs = blubsFromSeeds(many(6000));
  const hats = blubs.filter((blub) => blub.accessories.includes('hat')).length / blubs.length;
  assert.ok(Math.abs(hats - 0.3) < 0.03, String(hats));
  assert.ok(blubs.every((blub) => !(blub.accessories.includes('tie') && blub.accessories.includes('bowtie'))));
  assert.deepEqual(blubFromSeed('a', { accessoryChance: 0 }).accessories, []);
  assert.deepEqual(blubFromSeed('a', { accessories: [] , accessoryChance: 1 }).accessories, []);
  assert.deepEqual(blubFromSeed('a', { accessories: 'hat', accessoryChance: 1 }).accessories, ['hat']);
});

test('default faces are ones someone would keep', () => {
  const faces = new Set(blubsFromSeeds(many(4000)).map((blub) => blub.face));
  for (const face of ['angry', 'sad', 'scared']) assert.ok(!faces.has(face), face);
  assert.equal(blubFromSeed('a', { faces: 'angry' }).face, 'angry');
});

test('colours you name are drawn exactly, palette picks vary slightly', () => {
  assert.equal(blubFromSeed('a', { colors: '#123456' }).color, '#123456');
  assert.equal(blubFromSeed('a', { colors: 'mint' }).color, 'mint');
  assert.match(blubFromSeed('a', { colors: 'any' }).color, /^#[0-9a-f]{6}$/);
  const plain = blubsFromSeeds(many(200), { vary: false });
  assert.ok(plain.every((blub) => COLORS[blub.color] && blub.clay === undefined));
  assert.ok(new Set(blubsFromSeeds(many(200)).map((blub) => blub.color)).size > 60);
});

test('empty lists leave the field out, and flat has no light', () => {
  const blub = blubFromSeed('a', { shapes: [], faces: [], colors: [], finishes: 'flat', accessories: [] });
  assert.deepEqual(blub, { finish: 'flat', accessories: [], recipe: 1 });
});

test('bad input says what went wrong', () => {
  assert.throws(() => blubFromSeed(''), /non-empty/);
  assert.throws(() => blubFromSeed(undefined), /non-empty/);
  assert.throws(() => blubFromSeed('a', { recipe: 2 }), /Unknown recipe/);
  assert.throws(() => blubFromSeed('a', { palette: 'pastel' }), /Unknown palette/);
  assert.throws(() => blubFromSeed('a', { shapes: ['square'] }), /Unknown shape/);
  assert.throws(() => blubFromSeed('a', { accessories: ['cape'] }), /Unknown accessory/);
  assert.throws(() => blubFromSeed('a', { accessoryChance: 2 }), /accessoryChance/);
});

test('dark new colours take a softer highlight and the originals keep theirs', () => {
  const top = (color) => renderBlubSVG({ color }).match(/<stop offset="0%" stop-color="(#[0-9a-f]{6})"/)[1];
  assert.equal(top('brown'), mixHex('#8b5e3c', '#ffffff', 0.62));
  assert.equal(top('blue'), mixHex('#3b93f0', '#ffffff', 0.62));
  assert.notEqual(top('denim'), mixHex('#3c5a8c', '#ffffff', 0.62));
  assert.equal(top('butter'), mixHex('#fff0a3', '#ffffff', 0.62));
});

test('the result renders as it is', () => {
  for (const seed of many(30)) assert.match(renderBlubSVG(blubFromSeed(seed, { palette: 'kiln' })), /^<svg|<svg/);
  assert.equal(blubFromSeed(42).recipe, 1);
  assert.deepEqual(blubFromSeed(42), blubFromSeed('42'));
});
