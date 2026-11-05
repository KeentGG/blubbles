import { composeSnippet } from '../codegen.js';
import { namedColours } from '../options.js';

// The last colour move, so the code can show the call that ran: where it started,
// where it ended and how long it took. `smoothTo` equal to `color` marks a change
// this section made; anything else means the colour moved elsewhere and the
// snippet falls back to the current colour.
const moved = (state) =>
  state.smoothFrom != null && state.smoothTo === state.color && state.smoothFrom !== state.color;

export const smooth = {
  id: 'smooth',
  short: 'Change it smoothly',
  title: 'Change it smoothly',
  lede: 'Colour changes ease over a duration instead of jumping. Set the duration, then change the colour and watch the same move at a different speed.',
  defaults: {
    // The create option's default, so other sections' code only carries the
    // transition when it differs from the SDK default.
    transition: { duration: 0.4 },
    duration: 0.4,
    color: 'blue',
    smoothFrom: null,
    smoothTo: null,
    smoothDuration: 0.4,
  },
  create: (state) => ({ transition: { duration: state.duration } }),
  // Colour is the one obvious thing to change. The section also watches it so
  // the chosen duration applies to colour changes made anywhere on the page.
  apply: (state, previous, changed) => {
    if (!changed.has('color')) return null;
    return { method: 'set', args: [{ color: state.color }, { duration: state.duration }] };
  },
  controls: () => [
    {
      id: 'duration',
      type: 'range',
      legend: 'Duration',
      min: 0,
      max: 2,
      step: 0.1,
      format: (value) => `${value.toFixed(1)} s`,
      value: (state) => state.duration,
      patch: (value) => ({ duration: value }),
    },
    {
      id: 'change',
      type: 'color',
      legend: 'Change to',
      named: namedColours,
      value: (state) => state.color,
      patch: (value, state) =>
        value === state.color
          ? {}
          : {
              color: value,
              smoothFrom: state.color,
              smoothTo: value,
              smoothDuration: state.duration,
            },
    },
  ],
  setup({ store }) {
    // A colour can also change in Mount it. Record every colour move, including
    // this section's own (the values are already the same, so the extra render
    // writes identical code), so the snippet always shows the call the page made.
    let last = store.get();
    store.subscribe((state, previous, meta) => {
      if (meta?.reset) {
        last = state;
        return;
      }
      if (state.color !== last.color) {
        const previousColor = last.color;
        last = state;
        store.set({
          smoothFrom: previousColor,
          smoothTo: state.color,
          smoothDuration: state.duration,
        });
        return;
      }
      last = state;
    });
  },
  snippet: (state, context) => {
    const changed = moved(state);
    const from = changed ? state.smoothFrom : state.color;
    const options = context.options.map((entry) => {
      if (entry.key === 'color') return { ...entry, value: from, keys: ['color', 'smoothFrom', 'smoothTo'] };
      if (entry.key === 'transition') return { ...entry, keys: ['duration'] };
      return entry;
    });
    const calls = changed
      ? [{
          method: 'set',
          args: [{ color: state.color }, { duration: state.smoothDuration }],
          keys: ['color', 'smoothFrom'],
        }]
      : [];
    return composeSnippet({ ...context, options, calls });
  },
};
