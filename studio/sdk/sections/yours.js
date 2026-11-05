import { composeSnippet } from '../codegen.js';
import { label } from '../options.js';
import { colorHex, configQuery, wearOptions } from '/catalog.mjs';

let resetPage = () => {};

const colourName = (value) => (value.startsWith('#') ? value : label(value));
const accessoryName = (id) => label(id).toLowerCase();

function summary(state, defaults) {
  const parts = [];
  if (state.shape !== defaults.shape) parts.push(`${label(state.shape)} body`);
  if (state.face !== defaults.face) parts.push(`${label(state.face)} face`);
  if (state.color !== defaults.color) parts.push(`${colourName(state.color)} colour`);
  if (state.finish !== defaults.finish) parts.push(`${label(state.finish)} finish`);
  if (state.accessories.length > 0) {
    parts.push(state.accessories.map((item) => accessoryName(item.id)).join(' + '));
  }
  if (state.clayHighlight !== defaults.clayHighlight
    || state.clayShadow !== defaults.clayShadow
    || state.lightX !== defaults.lightX
    || state.lightY !== defaults.lightY) {
    parts.push('custom light');
  }
  if (state.eye !== defaults.eye) parts.push(`${colourName(state.eye)} eyes`);
  if (state.paper !== defaults.paper) parts.push(`${colourName(state.paper)} paper`);
  if (state.status !== defaults.status) parts.push(`${label(state.status)} status`);
  if (state.duration !== defaults.duration) parts.push(`${state.duration.toFixed(1)} s changes`);
  if (state.follow !== defaults.follow) parts.push(state.follow ? 'Following the pointer' : 'Follow off');
  else if (state.follow && state.radius > 0) parts.push(`Following within ${state.radius} px`);
  return parts.length === 0 ? 'Nothing changed yet.' : `Changed: ${parts.join(', ')}.`;
}

function studioHref(state) {
  const wear = state.accessories.map((item) => item.id);
  const tones = {};
  for (const item of state.accessories) {
    if (!item.color) continue;
    const slot = wearOptions.find((option) => option.id === item.id)?.slot;
    const hex = item.color.startsWith('#') ? item.color : colorHex(item.color);
    if (slot && hex) tones[slot] = hex;
  }
  const query = configQuery({
    shape: state.shape,
    face: state.face,
    color: state.color,
    finish: state.finish,
    wear,
    tones,
  });
  return `/${query}`;
}

function studioNote(state, defaults) {
  if (state.clayHighlight !== defaults.clayHighlight
    || state.clayShadow !== defaults.clayShadow
    || state.lightX !== defaults.lightX
    || state.lightY !== defaults.lightY
    || state.eye !== defaults.eye
    || state.paper !== defaults.paper
    || state.status !== defaults.status
    || state.follow !== defaults.follow
    || state.radius !== defaults.radius) {
    return 'Studio keeps the body, face, colour, finish and accessories. It cannot carry the light, eye, paper, status or follow yet.';
  }
  return '';
}

function setupYours({ el, slot, store, defaults, call }) {
  resetPage = () => {
    // Stop a running moment or action before the store returns to defaults.
    call({ method: 'stop', args: [] });
    call({ method: 'status', args: ['idle'] });
    store.reset();
  };

  const summaryLine = document.createElement('p');
  summaryLine.className = 'yours-summary';
  summaryLine.dataset.summary = '';

  const actions = document.createElement('p');
  actions.className = 'yours-studio';
  const link = document.createElement('a');
  link.className = 'btn';
  link.textContent = 'Open in Studio';
  const note = document.createElement('span');
  note.className = 'yours-note';
  const start = document.createElement('button');
  start.type = 'button';
  start.className = 'btn';
  start.textContent = 'Start over';
  start.dataset.action = 'start-over';
  start.addEventListener('click', () => resetPage());

  actions.append(link, note, start);
  // Summary, then the snippet (already in el), then the closing row.
  slot.append(summaryLine);
  el.append(actions);

  const sync = () => {
    const state = store.get();
    summaryLine.textContent = summary(state, defaults);
    link.href = studioHref(state);
    const text = studioNote(state, defaults);
    note.textContent = text;
    note.hidden = text === '';
  };
  let last = null;
  store.subscribe((state) => {
    if (last === null || JSON.stringify(state) !== JSON.stringify(last)) {
      last = state;
      sync();
    }
  });
  sync();
}

export const yours = {
  id: 'yours',
  short: 'Your blub',
  title: 'Your blub',
  lede: 'The whole setup as one snippet. Paste it into your app, or open the same blub in Studio.',
  defaults: {},
  create: () => ({}),
  controls: () => [],
  snippet: (state, context) => {
    const calls = [];
    if (state.follow) {
      calls.push({
        method: 'follow',
        args: state.radius > 0 ? ['pointer', { radius: state.radius }] : ['pointer'],
        keys: ['follow', 'radius'],
      });
    }
    return composeSnippet({ ...context, own: [], calls });
  },
  setup: setupYours,
};
