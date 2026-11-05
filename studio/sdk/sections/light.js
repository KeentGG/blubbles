import { composeSnippet } from '../codegen.js';
import { namedColours } from '../options.js';

// Clay only paints on the clay finish, so its keys hide on flat and a note says
// why. Offering them on flat would be a control that cannot change the blub.
const CLAY_KEYS = ['clayHighlight', 'clayShadow', 'lightX', 'lightY'];

const clayValue = (state) => ({
  highlight: state.clayHighlight,
  shadow: state.clayShadow,
  light: { x: state.lightX, y: state.lightY },
});

export const light = {
  id: 'light',
  short: 'Shape the light',
  title: 'Shape the light',
  lede: 'Clay lights the body from one point. Move the light, set the highlight and shadow, and choose what shows through the eyes and under the body.',
  defaults: {
    // The create option's default, so other sections' code only carries clay
    // when it differs from the SDK default. The four keys below drive it.
    clay: { highlight: 1, shadow: 1, light: { x: -0.32, y: -0.4 } },
    clayHighlight: 1,
    clayShadow: 1,
    lightX: -0.32,
    lightY: -0.4,
    eye: 'auto',
    paper: 'auto',
  },
  create: (state) => ({
    clay: clayValue(state),
    eye: state.eye,
    paper: state.paper,
  }),
  apply: (state, previous, changed) => {
    const patch = {};
    if (CLAY_KEYS.some((key) => changed.has(key))) patch.clay = clayValue(state);
    if (changed.has('eye')) patch.eye = state.eye;
    if (changed.has('paper')) patch.paper = state.paper;
    return Object.keys(patch).length > 0 ? { method: 'set', args: [patch] } : null;
  },
  controls: () => [
    {
      id: 'clay-highlight',
      type: 'range',
      legend: 'Highlight',
      min: 0,
      max: 2,
      step: 0.1,
      format: (value) => value.toFixed(1),
      shown: (state) => state.finish === 'clay',
      value: (state) => state.clayHighlight,
      patch: (value) => ({ clayHighlight: value }),
    },
    {
      id: 'clay-shadow',
      type: 'range',
      legend: 'Shadow',
      min: 0,
      max: 2,
      step: 0.1,
      format: (value) => value.toFixed(1),
      shown: (state) => state.finish === 'clay',
      value: (state) => state.clayShadow,
      patch: (value) => ({ clayShadow: value }),
    },
    {
      id: 'light-x',
      type: 'range',
      legend: 'Light x',
      min: -1,
      max: 1,
      step: 0.01,
      format: (value) => value.toFixed(2),
      shown: (state) => state.finish === 'clay',
      value: (state) => state.lightX,
      patch: (value) => ({ lightX: value }),
    },
    {
      id: 'light-y',
      type: 'range',
      legend: 'Light y',
      min: -1,
      max: 1,
      step: 0.01,
      format: (value) => value.toFixed(2),
      shown: (state) => state.finish === 'clay',
      value: (state) => state.lightY,
      patch: (value) => ({ lightY: value }),
    },
    {
      id: 'paper',
      type: 'color',
      legend: 'Paper',
      named: namedColours,
      allowAuto: true,
      value: (state) => (state.paper === 'auto' ? null : state.paper),
      patch: (value) => ({ paper: value ?? 'auto' }),
    },
    {
      id: 'eye',
      type: 'color',
      legend: 'Eye colour',
      named: namedColours,
      allowAuto: true,
      value: (state) => (state.eye === 'auto' ? null : state.eye),
      patch: (value) => ({ eye: value ?? 'auto' }),
    },
  ],
  setup({ slot, store }) {
    const note = document.createElement('p');
    note.className = 'sdk-note';
    note.dataset.note = 'flat';
    note.append('Clay is off while the finish is flat. Set Finish to Clay in ');
    const link = document.createElement('a');
    link.href = '#sdk-mount';
    link.textContent = 'Mount it';
    note.append(link, ' to shape the light.');

    slot.append(note);
    const sync = () => {
      note.hidden = store.get().finish !== 'flat';
    };
    store.subscribe(sync);
    sync();
  },
  snippet: (state, context) =>
    composeSnippet({
      ...context,
      options: context.options.map((entry) =>
        entry.key === 'clay' ? { ...entry, keys: CLAY_KEYS } : entry,
      ),
    }),
};
