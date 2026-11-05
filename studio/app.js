// Blubbles Studio: live renderer, controls and exports.
import {
  BlubEngine, SHAPE_BY_ID, EXPRESSION_BY_ID,
  renderSampleSVG as renderSVG, autoEye, autoPaper, INK, accessoryPartColor,
} from '/dist/engine-entry.js';
import {
  shapeOptions, faceOptions, colorOptions, moveOptions, wearOptions,
  parseConfig, configQuery, durationOf, randomSeed, seedConfig, paletteOptions, paletteOf, wearColors,
} from '/catalog.mjs';
import { createColorPicker } from './color-picker.js';
import { SHAPE_LABEL, FACE_LABEL, COLOR_LABEL } from '/dist/names.js';
import { colorHex } from '/dist/resolve.js';
import { createBlub } from '/dist/index.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch {} },
};
const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarsePointer = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v);
const PAPER_BG = '#ffffff';
const INK_BG = INK;
const STAGE_HEX = { paper: '#f5f6f2', ink: '#0b0e0c' };

const el = {
  linkState: $('link-state'), copyLink: $('copy-link'),
  aboutOpen: $('about-open'),
  stage: $('stage'), follow: $('follow-toggle'), play: $('play-toggle'), bg: $('bg-toggle'),
  preview: $('preview'), caption: $('caption'), captionNote: $('caption-note'), moves: $('moves'),
  wearGrid: $('wear-grid'), wearRows: $('wear-rows'), wearUnify: $('wear-unify'), wearUnifyInput: $('wear-unify-input'), wearUnifyLabel: $('wear-unify-label'), wearEmpty: $('wear-empty'), surprise: $('surprise'), shapeGrid: $('shape-grid'), faceGrid: $('face-grid'), seed: $('seed-input'), seedPalette: $('seed-palette'), finishNote: $('finish-note'), depth: $('depth-slider'), depthNote: $('turn-note'),
  exportSummary: $('export-summary'), formatRow: $('format-row'), bgSeg: $('bg-seg'),
  size: $('size-select'), duration: $('duration-select'), fps: $('fps-select'),
  hint: $('format-hint'), exportBtn: $('export-btn'), exportLabel: $('export-label'),
  exportMeta: $('export-meta'), progress: $('progress'), progressBar: $('progress-bar'),
  progressLabel: $('progress-label'), progressPct: $('progress-pct'), done: $('done'),
  doneText: $('done-text'), doneLink: $('done-link'), estimate: $('estimate'),
  png: $('download-png'), svg: $('download-svg'), about: $('about'), aboutClose: $('about-close'),
  aboutOk: $('about-ok'), toast: $('toast'), bell: $('bell'),
  momentPresets: $('moment-presets'), momentStatus: $('moment-status'), momentStop: $('moment-stop'),
  momentJson: $('moment-json'), momentPlay: $('moment-play'), momentError: $('moment-error'),
};

const state = {
  ...parseConfig(location.search),
  // Terminal is the dark theme, so its stage starts on ink unless a backdrop was picked.
  bg: store.get('blubbles.bg') || (document.documentElement.dataset.theme === 'terminal' ? 'ink' : 'paper'),
  follow: true,
  playing: !reduceMotion,
  move: null,
  tab: 'shape',
  export: {
    format: 'webp',
    size: 512,
    duration: 10.2,
    fps: 30,
    background: 'transparent',
  },
};

const bodyColor = () => (isHex(state.color) ? state.color.toLowerCase() : colorHex(state.color));
const colorTitle = () => (isHex(state.color) ? COLOR_LABEL[state.colorName] ?? 'Custom' : COLOR_LABEL[state.color] ?? 'Colour');
const colorSlug = () => (isHex(state.color) ? state.colorName ?? 'custom' : state.color);
const clayOption = () => (state.light ? { light: state.light } : undefined);
// Eyes contrast with the body on every backdrop, the same rule the SDK and exports use:
// dark on pale bodies, the studio's light paper on the rest.
const stageEye = () => (autoEye(bodyColor()) === INK ? INK : STAGE_HEX.paper);
const stagePaper = () => (autoEye(bodyColor()) === INK ? autoPaper(bodyColor()) : STAGE_HEX.paper);

/* live stage: one createBlub owns the clock and the SVG */
const wearList = () => wearColors(state);

function createEngine() {
  const b = new BlubEngine(
    100,
    'idle',
    SHAPE_BY_ID.get(state.shape)?.radii ?? null,
    EXPRESSION_BY_ID.get(state.face) ?? null,
  );
  b.setLook({ yaw: 0, pitch: 0, mix: 1, spin: 0, wander: 1 }, 0);
  b.setAccessories(wearList(), 0, true);
  b.setDepth(state.depth);
  return b;
}

el.preview.replaceChildren(); // drop the server-drawn first frame
const stageBlub = createBlub(el.preview, {
  shape: state.shape,
  face: state.face,
  color: state.color,
  finish: state.finish,
  clay: clayOption(),
  depth: state.depth,
  accessories: wearList(),
  paper: stagePaper(),
  eye: stageEye(),
  size: 640,
  status: 'idle',
  ariaLabel: 'Live blub preview',
});
stageBlub.el.style.width = '100%';
stageBlub.el.style.height = 'auto';

function syncStageStyle() {
  stageBlub.set({ paper: stagePaper(), eye: stageEye() }, { duration: 0 });
}

if (state.follow) stageBlub.follow('pointer', { onLeave: 'wander' });
else stageBlub.follow(null);
if (!state.playing) stageBlub.pause();

const bodyPicker = createColorPicker($('body-color'), {
  label: 'Body colour',
  palettes: paletteOptions,
  colors: colorOptions,
  onPick: ({ id, hex }) => setColor(id ?? hex),
});

/* ui builders */
function thumbSVG({ shape, face, uid, wear = wearList() }) {
  const color = bodyColor();
  const b = new BlubEngine(100, 'idle', SHAPE_BY_ID.get(shape).radii, EXPRESSION_BY_ID.get(face));
  b.setLook({ yaw: 0, pitch: 0, mix: 1, spin: 0, wander: 1 }, 0);
  b.setAccessories(wear, 0, true);
  const s = b.sample(2.18);
  return renderSVG(s, {
    color, size: 120, crop: 124, scale: 158,
    paper: autoPaper(color), eye: autoEye(color), clay: state.finish === 'clay', uid, background: null,
  });
}

function buildGrids() {
  el.shapeGrid.innerHTML = shapeOptions.map((o) => (
    `<button type="button" class="option" data-shape="${o.id}" aria-label="${o.label}">
      <span class="opt-art" data-thumb="s-${o.id}"></span>
      <span class="opt-name">${o.label}</span>
    </button>`
  )).join('');

  el.faceGrid.innerHTML = faceOptions.map((o) => (
    `<button type="button" class="option" data-face="${o.id}" aria-label="${o.label}">
      <span class="opt-art" data-thumb="f-${o.id}"></span>
      <span class="opt-name">${o.label}</span>
    </button>`
  )).join('');


  el.wearGrid.innerHTML = wearOptions.map((o) => (
    `<button type="button" class="option" data-wear="${o.id}" aria-pressed="false" aria-label="${o.label}">
      <span class="opt-art" data-thumb="w-${o.id}"></span>
      <span class="opt-name">${o.label}</span>
    </button>`
  )).join('');

  el.moves.innerHTML = moveOptions.map((o) => (
    `<button type="button" class="move-btn${o.id === 'idle' ? ' is-active' : ''}" data-move="${o.id}">${o.label}</button>`
  )).join('');
}

function refreshThumbs() {
  const color = bodyColor();
  for (const o of shapeOptions) {
    const host = document.querySelector(`[data-thumb="s-${o.id}"]`);
    if (host) host.innerHTML = thumbSVG({ shape: o.id, face: state.face, uid: `sh-${o.id}` });
  }
  for (const o of faceOptions) {
    const host = document.querySelector(`[data-thumb="f-${o.id}"]`);
    if (host) host.innerHTML = thumbSVG({ shape: state.shape, face: o.id, uid: `fa-${o.id}` });
  }
  for (const o of wearOptions) {
    const host = document.querySelector(`[data-thumb="w-${o.id}"]`);
    if (host) {
      // Each card shows that item alone, on your blub, whatever else is worn.
      host.innerHTML = thumbSVG({
        shape: state.shape, face: state.face, uid: `we-${o.id}`,
        wear: wearColors({ ...state, wear: [o.id] }),
      });
    }
  }
  document.documentElement.style.setProperty('--bot', color);
}

const wearName = (id) => wearOptions.find((o) => o.id === id).label;
const wornIn = (slot) => state.wear.find((id) => wearOptions.find((o) => o.id === id).slot === slot);
/** The colour rows the current outfit needs, in the order worn things sit on the body. */
function wearColorRows() {
  const head = wornIn('head');
  const neck = wornIn('neck');
  const lip = wornIn('lip');
  const rows = [];
  if (state.unify && head && neck) {
    rows.push({ slot: 'all', label: `${wearName(head)} and ${wearName(neck).toLowerCase()}`, value: state.tone });
  } else {
    const shared = (slot) => (state.unify ? state.tone : state.tones[slot]) ?? null;
    if (head) rows.push({ slot: 'head', label: wearName(head), value: shared('head') });
    if (neck) rows.push({ slot: 'neck', label: wearName(neck), value: shared('neck') });
  }
  if (lip) rows.push({ slot: 'lip', label: wearName(lip), value: state.tones.lip ?? null });
  return rows;
}
let wearRowsKey = '';
let wearPickers = new Map();
let openWearSlot = null;
function syncWearColors() {
  const rows = wearColorRows();
  // Auto says what it does: black on most bodies, cream on a very dark one.
  const lipDefault = accessoryPartColor({ color: 'lip', shade: 0 }, bodyColor()) === '#000000' ? 'Black' : 'Cream';
  const key = rows.map((r) => `${r.slot}:${r.label}`).join('|') + lipDefault;
  if (key !== wearRowsKey) {
    wearRowsKey = key;
    el.wearRows.innerHTML = rows.map((r) => `
      <details class="wear-color" name="wear-color" data-tone-slot="${r.slot}"${r.slot === openWearSlot ? ' open' : ''}>
        <summary>
          <span class="label">${r.label}</span>
          <span class="wear-value"><span class="cp-chip" aria-hidden="true"></span><span class="wear-value-name"></span></span>
        </summary>
        <div class="wear-picker"></div>
      </details>`).join('');
    wearPickers = new Map(rows.map((r) => {
      const row = el.wearRows.querySelector(`[data-tone-slot="${r.slot}"]`);
      row.addEventListener('toggle', () => {
        if (row.open) openWearSlot = r.slot;
        else if (openWearSlot === r.slot) openWearSlot = null;
      });
      return [r.slot, createColorPicker(row.querySelector('.wear-picker'), {
        label: r.label,
        palettes: paletteOptions,
        colors: colorOptions,
        auto: r.slot === 'lip'
          ? { label: lipDefault, title: 'The default mustache colour' }
          : { label: 'Auto', title: 'Picked from the body colour' },
        onPick: ({ hex }) => setTone(r.slot, hex ?? 'auto'),
      })];
    }));
  }
  for (const r of rows) {
    const picker = wearPickers.get(r.slot);
    picker.set(r.value);
    const row = el.wearRows.querySelector(`[data-tone-slot="${r.slot}"]`);
    const chip = row.querySelector('.wear-value .cp-chip');
    chip.style.background = picker.hex ?? '';
    chip.classList.toggle('is-auto', !picker.hex);
    row.querySelector('.wear-value-name').textContent = picker.label;
  }
  const head = wornIn('head');
  const neck = wornIn('neck');
  el.wearUnify.hidden = !(head && neck);
  if (head && neck) el.wearUnifyLabel.textContent = `Same colour for ${wearName(head).toLowerCase()} and ${wearName(neck).toLowerCase()}`;
  el.wearUnifyInput.checked = state.unify;
  el.wearEmpty.hidden = rows.length > 0;
}

function syncSelection() {
  document.querySelectorAll('[data-shape]').forEach((b) => b.classList.toggle('is-on', b.dataset.shape === state.shape));
  document.querySelectorAll('[data-face]').forEach((b) => b.classList.toggle('is-on', b.dataset.face === state.face));
  bodyPicker.set(state.color, state.colorName);
  if (document.activeElement !== el.seed) el.seed.value = state.seed ?? '';
  el.seedPalette.textContent = paletteOptions.find((p) => p.id === state.palette).label;
  document.querySelectorAll('[data-wear]').forEach((b) => {
    const on = state.wear.includes(b.dataset.wear);
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  syncWearColors();
}

function syncCaption() {
  el.caption.innerHTML = `${SHAPE_LABEL[state.shape]} <span>/</span> ${FACE_LABEL[state.face]} <span>/</span> ${colorTitle()}`;
}

function syncMoves() {
  document.querySelectorAll('[data-move]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.move === (state.move ?? 'idle'));
  });
}

function syncFinish() {
  document.querySelectorAll('[data-finish]').forEach((b) => b.classList.toggle('is-on', b.dataset.finish === state.finish));
  el.finishNote.textContent = state.finish === 'clay' ? 'Clay adds the light.' : 'Flat and graphic.';
}

function syncTurn() {
  el.depth.value = String(state.depth);
  el.depthNote.textContent = state.depth === 0 ? 'The body stays flat.' : 'How far the whole body turns.';
}

function syncBg() {
  el.stage.dataset.bg = state.bg;
  el.bg.querySelector('span').textContent = state.bg === 'paper' ? 'Paper' : state.bg === 'ink' ? 'Ink' : 'Checker';
}

function syncFollow() {
  el.follow.classList.toggle('is-on', state.follow);
  el.follow.setAttribute('aria-pressed', String(state.follow));
  el.captionNote.textContent = state.follow
    ? (coarsePointer ? 'It blinks and breathes on its own.' : 'Move your cursor. It will look.')
    : 'Gaze is resting.';
}

function syncPlay() {
  el.play.querySelector('span').textContent = state.playing ? 'Pause' : 'Play';
  el.play.querySelector('use').setAttribute('href', state.playing ? '#i-pause' : '#i-play');
  el.play.classList.toggle('is-on', !state.playing);
}

let urlTimer;
function syncURL() {
  clearTimeout(urlTimer);
  urlTimer = setTimeout(() => {
    const url = `${location.pathname}${configQuery(state)}`;
    history.replaceState(null, '', url);
    el.linkState.textContent = 'Link saves your blub';
    el.linkState.classList.add('is-flash');
    setTimeout(() => el.linkState.classList.remove('is-flash'), 700);
  }, 120);
}

let syncQueued = false;
function scheduleSync() {
  if (syncQueued) return;
  syncQueued = true;
  requestAnimationFrame(() => {
    syncQueued = false;
    syncSelection();
    syncCaption();
    syncFinish();
    syncTurn();
    refreshThumbs();
    syncURL();
  });
}

/* actions */
function setShape(id) {
  if (!SHAPE_BY_ID.has(id)) return;
  state.seed = null;
  stopMoment('Stopped');
  state.shape = id;
  stageBlub.set({ shape: id });
  scheduleSync();
}
function setFace(id) {
  if (!EXPRESSION_BY_ID.has(id)) return;
  state.seed = null;
  stopMoment('Stopped');
  state.face = id;
  stageBlub.set({ face: id });
  scheduleSync();
}
function setColor(value) {
  if (value !== 'custom' && !isHex(value) && !colorOptions.some((c) => c.id === value)) return;
  stopMoment('Stopped');
  state.seed = null;
  state.colorName = null;
  state.color = value === 'custom' ? bodyColor() : value;
  // Picking a colour from a palette makes it the palette seeds draw from.
  if (!isHex(value) && value !== 'custom') state.palette = paletteOf(value);
  stageBlub.set({ color: state.color }, { duration: 0 });
  syncStageStyle();
  scheduleSync();
}
function toggleWear(id) {
  state.seed = null;
  stopMoment('Stopped');
  const on = state.wear.includes(id);
  const slot = wearOptions.find((o) => o.id === id).slot;
  const others = state.wear.filter((w) => wearOptions.find((o) => o.id === w).slot !== slot);
  state.wear = on ? others : [...others, id];
  stageBlub.set({ accessories: wearList() });
  scheduleSync();
}
function setTone(slot, value) {
  state.seed = null;
  stopMoment('Stopped');
  const hex = value === 'auto' ? null : value;
  if (slot === 'all' || (state.unify && slot !== 'lip')) state.tone = hex;
  else state.tones = { ...state.tones, [slot]: hex };
  stageBlub.set({ accessories: wearList() });
  scheduleSync();
}
function setUnify(on) {
  state.seed = null;
  stopMoment('Stopped');
  if (on) {
    // Nothing should jump: the shared colour starts as the one already showing.
    state.tone = state.tones.head ?? state.tones.neck ?? null;
  } else {
    // Each item keeps the shared colour until it is changed.
    state.tones = { ...state.tones, head: state.tone, neck: state.tone };
    state.tone = null;
  }
  state.unify = on;
  stageBlub.set({ accessories: wearList() });
  scheduleSync();
}
function setFinish(value) {
  state.seed = null;
  stopMoment('Stopped');
  state.finish = value === 'flat' ? 'flat' : 'clay';
  stageBlub.set({ finish: state.finish });
  scheduleSync();
}
function setDepth(value) {
  state.depth = clamp(value, 0, 1);
  stageBlub.set({ depth: state.depth });
  scheduleSync();
}

const MOVE_ACTIONS = {
  wink: 'wink', notify: 'notify', exclaim: 'exclaim', egg: 'hatch', hexagon: 'crystallize',
  play: 'celebrate', orbit: 'orbit', swirl: 'swirl', burst: 'burst', comet: 'comet',
};
const MOVE_STATUSES = { thinking: 'thinking', wide: 'listening', alert: 'alert', sleep: 'sleeping' };
let moveTimer = 0;
let moveToken = 0;
let moveStartedAt = 0;

function clearMove() {
  moveToken++;
  clearTimeout(moveTimer);
  moveTimer = 0;
  state.move = null;
  syncMoves();
}

function ensurePlaying() {
  if (state.playing) return;
  state.playing = true;
  stageBlub.resume();
  syncPlay();
}

function playMove(id) {
  interruptMoment();
  clearMove();
  if (id !== 'idle') ensurePlaying();
  const token = ++moveToken;
  moveStartedAt = stageBlub.time;
  state.move = id === 'idle' ? null : id;
  if (id === 'idle') {
    stageBlub.status('idle');
  } else if (MOVE_ACTIONS[id]) {
    const action = MOVE_ACTIONS[id];
    stageBlub.play(action, { interrupt: true }).then(() => {
      if (token === moveToken && state.move === id) {
        state.move = null;
        syncMoves();
      }
    });
  } else if (MOVE_STATUSES[id]) {
    stageBlub.status(MOVE_STATUSES[id]);
    moveTimer = setTimeout(() => {
      if (token === moveToken && state.move === id) {
        state.move = null;
        stageBlub.status('idle');
        syncMoves();
      }
    }, durationOf(id) * 1000);
  }
  syncMoves();
}

/* preview controls */
el.shapeGrid.addEventListener('click', (e) => {
  const b = e.target.closest('[data-shape]');
  if (b) setShape(b.dataset.shape);
});
el.faceGrid.addEventListener('click', (e) => {
  const b = e.target.closest('[data-face]');
  if (b) setFace(b.dataset.face);
});
el.wearGrid.addEventListener('click', (e) => {
  const b = e.target.closest('[data-wear]');
  if (b) toggleWear(b.dataset.wear);
});
el.wearUnifyInput.addEventListener('change', () => setUnify(el.wearUnifyInput.checked));
el.moves.addEventListener('click', (e) => {
  const b = e.target.closest('[data-move]');
  if (b) playMove(b.dataset.move);
});

document.querySelectorAll('[data-finish]').forEach((b) => b.addEventListener('click', () => setFinish(b.dataset.finish)));
el.depth.addEventListener('input', () => setDepth(Number(el.depth.value)));

// A seed sets the whole blub at once, exactly as the SDK and API draw it.
function applySeed(seed) {
  stopMoment('Stopped');
  Object.assign(state, seedConfig(seed, state.palette));
  stageBlub.set(
    { shape: state.shape, face: state.face, color: state.color, finish: state.finish, depth: state.depth, accessories: wearList(), clay: clayOption() },
    { duration: 0 },
  );
  syncStageStyle();
  scheduleSync();
}

el.seed.addEventListener('change', () => {
  const seed = el.seed.value.trim();
  if (seed) applySeed(seed);
  else el.seed.value = state.seed ?? '';
});
el.seed.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') el.seed.blur();
});

el.surprise.addEventListener('click', () => {
  stopMoment('Stopped');
  applySeed(randomSeed());
  const pool = moveOptions.filter((m) => m.id !== 'idle');
  playMove(pool[Math.floor(Math.random() * pool.length)].id);
});

el.follow.addEventListener('click', () => {
  state.follow = !state.follow;
  if (state.follow) stageBlub.follow('pointer', { onLeave: 'wander' });
  else stageBlub.follow(null);
  syncFollow();
});

el.play.addEventListener('click', () => {
  state.playing = !state.playing;
  if (state.playing) stageBlub.resume();
  else stageBlub.pause();
  syncPlay();
});

el.bg.addEventListener('click', () => {
  state.bg = state.bg === 'paper' ? 'ink' : state.bg === 'ink' ? 'checker' : 'paper';
  store.set('blubbles.bg', state.bg);
  document.documentElement.dataset.stage = state.bg;
  syncBg();
  syncStageStyle();
});

/* tabs */
const tabs = [...document.querySelectorAll('.tab')];
function setTab(name) {
  state.tab = name;
  for (const tab of tabs) {
    const on = tab.dataset.pane === name;
    tab.classList.toggle('is-active', on);
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
  }
  for (const pane of document.querySelectorAll('.pane')) pane.hidden = pane.id !== `pane-${name}`;
}
tabs.forEach((tab) => {
  tab.addEventListener('click', () => setTab(tab.dataset.pane));
  tab.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const i = tabs.indexOf(tab);
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
    next.focus();
    setTab(next.dataset.pane);
  });
});

/* theme and logo live in shell.js */

/* copy link */
el.copyLink.addEventListener('click', async () => {
  try {
    const url = `${location.origin}${location.pathname}${configQuery(state)}`;
    history.replaceState(null, '', url);
    await navigator.clipboard.writeText(url);
    toast('Link copied');
    el.linkState.textContent = 'Copied';
    setTimeout(() => { el.linkState.textContent = 'Link saves your blub'; }, 2000);
  } catch {
    toast('Could not access the clipboard');
  }
});

/* about */
el.aboutOpen.addEventListener('click', () => el.about.showModal());
el.aboutClose.addEventListener('click', () => el.about.close());
el.aboutOk.addEventListener('click', () => el.about.close());
el.about.addEventListener('click', (e) => {
  if (e.target === el.about) el.about.close();
});

/* export settings */
const FORMAT_HINTS = {
  webp: 'Animated WebP keeps soft alpha and stays small. The safe modern pick.',
  apng: 'APNG is lossless with full alpha. Bigger, but pixel perfect.',
  gif: 'GIF works almost everywhere, but only one transparent colour. 256 px is kinder.',
  mp4: 'MP4 plays everywhere and has no alpha, so it renders on Ink or Paper.',
};
let exportBusy = false;
const FORMAT_NAME = { webp: 'WebP', apng: 'APNG', gif: 'GIF', mp4: 'MP4' };
const BPP = { webp: 0.75, apng: 2.2, gif: 2.2, mp4: 0.04 };

function bytesLabel(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1e3))} KB`;
}
function estimateBytes() {
  const { format, size, duration, fps, background } = state.export;
  const frames = Math.round(duration * fps);
  const base = BPP[format] * size ** 1.5 * frames * (background === 'transparent' ? 1.05 : 0.9);
  return { bytes: base, frames };
}

function syncExport() {
  const ex = state.export;
  if (ex.format === 'mp4' && ex.background === 'transparent') ex.background = 'ink';
  document.querySelectorAll('[data-format]').forEach((b) => b.classList.toggle('is-on', b.dataset.format === ex.format));
  document.querySelectorAll('#bg-seg [data-bg]').forEach((b) => {
    b.classList.toggle('is-on', b.dataset.bg === ex.background);
    b.disabled = ex.format === 'mp4' && b.dataset.bg === 'transparent';
  });
  el.size.value = String(ex.size);
  el.duration.value = String(ex.duration);
  el.fps.value = String(ex.fps);
  el.hint.textContent = FORMAT_HINTS[ex.format];
  const { bytes, frames } = estimateBytes();
  const gifWarn = ex.format === 'gif' && ex.size > 256 ? ' GIF at this size is heavy, 256 px is recommended.' : '';
  el.estimate.textContent = `About ${bytesLabel(bytes)}, ${frames} frames.${gifWarn}`;
  if (!exportBusy) el.exportLabel.textContent = `Download ${FORMAT_NAME[ex.format]}`;
  el.exportMeta.textContent = `${ex.size} px`;
  const bgName = { transparent: 'clear', ink: 'on ink', paper: 'on paper' }[ex.background];
  el.exportSummary.textContent = `${FORMAT_NAME[ex.format]} / ${ex.size} px / ${ex.duration} s / ${bgName}`;
}

el.formatRow.addEventListener('click', (e) => {
  const b = e.target.closest('[data-format]');
  if (!b) return;
  state.export.format = b.dataset.format;
  syncExport();
});
el.bgSeg.addEventListener('click', (e) => {
  const b = e.target.closest('[data-bg]');
  if (!b || b.disabled) return;
  state.export.background = b.dataset.bg;
  syncExport();
});
el.size.addEventListener('change', () => { state.export.size = Number(el.size.value); syncExport(); });
el.duration.addEventListener('change', () => { state.export.duration = Number(el.duration.value); syncExport(); });
el.fps.addEventListener('change', () => { state.export.fps = Number(el.fps.value); syncExport(); });

/* export job */
let pollTimer = null;

function setProgress(p, label) {
  const pct = Math.round(clamp(p, 0, 1) * 100);
  el.progress.hidden = false;
  el.progressBar.style.width = `${pct}%`;
  el.progressPct.textContent = `${pct}%`;
  el.progress.setAttribute('aria-valuenow', String(pct));
  if (label) el.progressLabel.textContent = label;
}

async function startExport() {
  if (exportBusy) return;
  exportBusy = true;
  el.done.hidden = true;
  el.progress.hidden = false;
  setProgress(0.01, 'Warming up');
  el.exportBtn.disabled = true;
  el.exportLabel.textContent = 'Rendering';

  const payload = {
    shape: state.shape,
    face: state.face,
    color: state.color,
    finish: state.finish,
    depth: state.depth,
    light: state.light,
    wear: state.wear,
    unify: state.unify,
    tone: state.tone,
    tones: state.tones,
    ...state.export,
  };

  try {
    const res = await fetch('/api/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Export failed' }));
      const message = err.error || 'Export failed';
      const retry = Number(res.headers.get('retry-after'));
      // 429 is a wait, not a breakage: say what happened and when to try again.
      if (res.status === 429 && Number.isFinite(retry) && retry > 0) {
        throw new Error(`${message} Try again in ${Math.ceil(retry)} s.`);
      }
      throw new Error(message);
    }
    const { id } = await res.json();
    pollJob(id);
  } catch (err) {
    exportBusy = false;
    el.exportBtn.disabled = false;
    el.exportLabel.textContent = 'Try again';
    // Keep the notice in the progress line so it reads as a state, not a crash.
    setProgress(0, err.message || 'Export failed');
    toast(err.message || 'Export failed');
  }
}

async function pollJob(id) {
  clearTimeout(pollTimer);
  try {
    const res = await fetch(`/api/jobs/${id}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('Lost the export job');
    const job = await res.json();
    if (job.state === 'error') throw new Error(job.message || 'Export failed');
    if (job.state === 'queued') {
      el.exportLabel.textContent = 'Queued';
      setProgress(0, job.message || 'Waiting for your turn');
    } else {
      if (job.state === 'rendering') el.exportLabel.textContent = 'Rendering';
      setProgress(job.progress, job.message);
    }
    if (job.state === 'done') {
      exportBusy = false;
      el.exportBtn.disabled = false;
      el.exportLabel.textContent = `Download ${FORMAT_NAME[state.export.format]}`;
      el.done.hidden = false;
      el.doneText.textContent = `${bytesLabel(job.bytes)}, ${job.frames} frames`;
      el.doneLink.href = job.url;
      el.doneLink.download = job.filename;
      setProgress(1, 'Ready');
      const a = document.createElement('a');
      a.href = job.url;
      a.download = job.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('Animation ready');
      return;
    }
    pollTimer = setTimeout(() => pollJob(id), 360);
  } catch (err) {
    exportBusy = false;
    el.exportBtn.disabled = false;
    el.exportLabel.textContent = 'Try again';
    el.progressLabel.textContent = err.message || 'Export failed';
    toast(err.message || 'Export failed');
  }
}

el.exportBtn.addEventListener('click', startExport);

/* stills */
function exportBackground() {
  if (state.export.background === 'ink') return INK_BG;
  if (state.export.background === 'paper') return PAPER_BG;
  return null;
}
function stillSVG(size) {
  const bg = exportBackground();
  const paper = bg ?? autoPaper(bodyColor());
  const eye = bg ?? autoEye(bodyColor());
  const b = createEngine();
  b.setLook({ yaw: 0, pitch: 0, mix: 1, spin: 0, wander: 0 }, 0);
  let sampleTime;
  if (state.move) {
    b.setState(state.move, 0);
    sampleTime = Math.max(0, stageBlub.time - moveStartedAt);
  } else {
    sampleTime = Math.max(0.35, stageBlub.time);
  }
  const s = b.sample(sampleTime);
  return renderSVG(s, {
    color: bodyColor(), size, crop: 124, scale: 158,
    paper, eye, clay: state.finish === 'clay', clayLight: state.light ?? undefined, uid: 'still', background: bg,
  });
}
function filename(ext) {
  const shape = state.shape;
  const face = state.face;
  return `blubbles-${shape}-${face}-${colorSlug()}-${state.export.size}.${ext}`;
}
function download(file, name) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

el.svg.addEventListener('click', () => {
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n${stillSVG(state.export.size)}`;
  download(new Blob([svg], { type: 'image/svg+xml' }), filename('svg'));
  toast('SVG saved');
});

el.png.addEventListener('click', async () => {
  const size = state.export.size;
  try {
    const svg = stillSVG(size);
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, size, size);
    URL.revokeObjectURL(url);
    const file = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG failed'))), 'image/png'));
    download(file, filename('png'));
    toast('PNG saved');
  } catch {
    toast('Could not draw the PNG');
  }
});


/* moments */
const MOMENT_DEFAULT = '[{ "face":"surprised", "look":"#bell", "play":"notify" }, { "wait":0.4 }, { "face":"happy", "hold":0.6 }]';
const MOMENT_PRESETS = {
  newNotification: [
    { face: 'surprised', look: '#bell', play: 'notify' },
    { face: 'happy', hold: 0.6 },
  ],
  success: [
    { face: 'excited', play: 'celebrate' },
    { face: 'happy', hold: 0.6 },
  ],
  error: [
    { face: 'sad', play: 'exclaim' },
    { face: 'neutral' },
  ],
  greeting: [
    { face: 'happy', play: 'wink' },
    { follow: 'pointer' },
  ],
  thinkingDone: [
    { status: 'thinking' },
    { face: 'curious', hold: 0.4 },
    { face: 'happy', hold: 0.6 },
  ],
};
const momentState = { playing: false, count: 0, cancelLabel: 'Stopped' };

function showMomentMessage(message, warning = false) {
  el.momentError.textContent = message;
  el.momentError.dataset.warning = String(warning);
  el.momentError.hidden = !message;
}
function clearMomentMessage() {
  el.momentError.textContent = '';
  el.momentError.hidden = true;
}
function setMomentStatus(text, playing = momentState.playing) {
  el.momentStatus.textContent = text;
  el.momentStatus.classList.toggle('is-playing', playing);
}
function prettyMoments(beats) {
  return JSON.stringify(beats, null, 2);
}
function missingLook(beats) {
  const check = (beat) => {
    if (typeof beat?.look === 'string' && beat.look && !document.querySelector(beat.look)) {
      return beat.look;
    }
    return null;
  };
  for (const beat of beats) {
    const direct = check(beat);
    if (direct) return direct;
    if (beat?.cue) {
      for (const cue of Array.isArray(beat.cue) ? beat.cue : [beat.cue]) {
        const found = check(cue);
        if (found) return found;
      }
    }
  }
  return null;
}
function stopMoment(label = 'Stopped') {
  if (!momentState.playing) return;
  momentState.cancelLabel = label;
  stageBlub.stop();
}
function interruptMoment() {
  stopMoment('Interrupted');
}
function prepareMoments(beats) {
  ensurePlaying();
  clearMove();
  momentState.count = beats.length;
  clearMomentMessage();
  const absent = missingLook(beats);
  if (absent) showMomentMessage(`Look target not found: ${absent}. That look will be skipped.`, true);
}
function playMoments(name, beats) {
  try {
    stageBlub.define(name, beats, { restore: 'all' });
  } catch (error) {
    showMomentMessage(error.message || String(error));
    return;
  }
  prepareMoments(beats);
  try {
    const running = stageBlub.run(name, {}, { restore: 'all' });
    running.catch((error) => showMomentMessage(error.message || String(error)));
  } catch (error) {
    showMomentMessage(error.message || String(error));
  }
}
function playJSON() {
  let beats;
  try {
    beats = JSON.parse(el.momentJson.value);
  } catch (error) {
    showMomentMessage(`Bad JSON: ${error.message}`);
    return;
  }
  if (!Array.isArray(beats)) {
    showMomentMessage('Your own moment must be a JSON array of beats.');
    return;
  }
  playMoments('custom', beats);
}
function buildMoments() {
  const saved = store.get('blubbles.moments.json');
  if (saved) el.momentJson.value = saved;
  for (const [name, beats] of Object.entries(MOMENT_PRESETS)) {
    stageBlub.define(name, beats, { restore: 'all' });
  }
  stageBlub.on('moment:start', () => {
    clearMove();
    momentState.playing = true;
    momentState.cancelLabel = 'Stopped';
    setMomentStatus('Starting', true);
    el.momentStop.disabled = false;
  });
  stageBlub.on('moment:beat', (event) => {
    setMomentStatus(`Beat ${event.index + 1} of ${momentState.count}`, true);
  });
  stageBlub.on('moment:end', (event) => {
    momentState.playing = false;
    el.momentStop.disabled = true;
    const label = event.status === 'completed' ? 'Done' : event.status === 'interrupted' ? 'Interrupted' : momentState.cancelLabel;
    momentState.cancelLabel = 'Stopped';
    setMomentStatus(label, false);
  });
  el.momentPresets.addEventListener('click', (event) => {
    const button = event.target.closest('[data-moment]');
    if (!button) return;
    const beats = MOMENT_PRESETS[button.dataset.moment];
    if (!beats) return;
    el.momentJson.value = prettyMoments(beats);
    store.set('blubbles.moments.json', el.momentJson.value);
    playMoments(button.dataset.moment, beats);
  });
  el.momentPlay.addEventListener('click', playJSON);
  el.momentStop.addEventListener('click', () => stopMoment('Stopped'));
  el.momentJson.addEventListener('input', () => store.set('blubbles.moments.json', el.momentJson.value));
  el.momentJson.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      playJSON();
    }
  });
  if (!el.momentJson.value.trim()) el.momentJson.value = MOMENT_DEFAULT;
}

/* bell */
const BELL_KEY = 'blubbles.bell';
const BELL_DEFAULT = { x: 0.72, y: 0.3 };
let bellPos = { ...BELL_DEFAULT };
let bellDrag = null;

function clampBell(x, y) {
  return { x: clamp(x, 0.02, 0.98), y: clamp(y, 0.03, 0.97) };
}
function placeBell(x, y, persist = true) {
  const rect = el.stage.getBoundingClientRect();
  const half = (el.bell.offsetWidth || 44) / 2;
  const px = clamp(x * rect.width, half + 8, Math.max(half + 8, rect.width - half - 8));
  const py = clamp(y * rect.height, half + 8, Math.max(half + 8, rect.height - half - 8));
  bellPos = clampBell(px / rect.width, py / rect.height);
  el.bell.style.left = `${px}px`;
  el.bell.style.top = `${py}px`;
  if (persist) store.set(BELL_KEY, JSON.stringify(bellPos));
}
function loadBell() {
  try {
    const saved = JSON.parse(store.get(BELL_KEY) || 'null');
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) return clampBell(saved.x, saved.y);
  } catch {}
  return { ...BELL_DEFAULT };
}
function applyBell(pos) {
  placeBell(pos.x, pos.y, false);
}
function moveBellBy(clientX, clientY) {
  const rect = el.stage.getBoundingClientRect();
  placeBell((clientX - rect.left) / rect.width, (clientY - rect.top) / rect.height);
}
function buildBell() {
  applyBell(loadBell());
  el.bell.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const rect = el.bell.getBoundingClientRect();
    bellDrag = {
      pointerId: event.pointerId,
      dx: event.clientX - (rect.left + rect.width / 2),
      dy: event.clientY - (rect.top + rect.height / 2),
    };
    el.bell.setPointerCapture(event.pointerId);
  });
  el.bell.addEventListener('pointermove', (event) => {
    if (!bellDrag || event.pointerId !== bellDrag.pointerId) return;
    moveBellBy(event.clientX - bellDrag.dx, event.clientY - bellDrag.dy);
  });
  const endDrag = (event) => {
    if (!bellDrag || event.pointerId !== bellDrag.pointerId) return;
    try { el.bell.releasePointerCapture(event.pointerId); } catch {}
    bellDrag = null;
  };
  el.bell.addEventListener('pointerup', endDrag);
  el.bell.addEventListener('pointercancel', endDrag);
  el.bell.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 24 : 8;
    const rect = el.stage.getBoundingClientRect();
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    placeBell((parseFloat(el.bell.style.left) + dx) / rect.width, (parseFloat(el.bell.style.top) + dy) / rect.height);
  });
  window.addEventListener('resize', () => placeBell(bellPos.x, bellPos.y, false));
}

/* toast */
let toastTimer;
function toast(message) {
  el.toast.textContent = message;
  el.toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('is-visible'), 2300);
}

/* boot */
buildGrids();
syncBg();
syncFollow();
syncPlay();
syncFinish();
syncTurn();
syncSelection();
syncCaption();
syncExport();
setTab(state.tab);
refreshThumbs();
buildMoments();
buildBell();

/* keyboard: the shortcuts shown on the buttons. Never while typing or with a modifier. */
const KEYS = {
  d: () => el.exportBtn.click(),
  s: () => el.surprise.click(),
  c: () => el.copyLink.click(),
  f: () => el.follow.click(),
  p: () => el.play.click(),
  b: () => el.bg.click(),
  1: () => $('tab-shape').click(),
  2: () => $('tab-face').click(),
  3: () => $('tab-color').click(),
  4: () => $('tab-wear').click(),
};
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t.closest?.('input, textarea, select, [contenteditable], dialog[open], [popover]:popover-open')) return;
  const run = KEYS[e.key.toLowerCase()];
  if (!run) return;
  e.preventDefault();
  run();
});
