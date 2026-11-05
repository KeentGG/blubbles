import { composeSnippet } from '../codegen.js';

// The page's own blub runs on the auto clock. It pauses it and calls render(t),
// which the SDK allows on an auto clock, so the scrubber shows the same frames a
// manual clock would. The reader's snippet uses `clock: 'manual'` because that is
// what their own code should do. fps is create-only, so it is in the snippet and
// in the note, never a live control.
const FPS = 30;
const RANGE_MAX = 10;
const round = (value) => Math.round(value * 100) / 100;

export const clock = {
  id: 'clock',
  short: 'Own the clock',
  title: 'Own the clock',
  lede: "The live blub runs on the auto clock; this page pauses it and calls render(t) so you can scrub. With clock: 'manual', render and tick are all you need.",
  defaults: { clockTime: 0, clockPaused: false },
  create: () => ({}),
  apply: (state, previous, changed) => {
    const calls = [];
    if (changed.has('clockPaused')) {
      calls.push(state.clockPaused ? { method: 'pause', args: [] } : { method: 'resume', args: [] });
    }
    if (changed.has('clockTime')) calls.push({ method: 'render', args: [state.clockTime] });
    return calls.length > 0 ? calls : null;
  },
  controls: () => [],
  setup({ el, slot, store, blub }) {
    const field = document.createElement('fieldset');
    field.className = 'ctl';
    field.dataset.control = 'scrub';
    const legend = document.createElement('legend');
    legend.textContent = 'Time';
    const row = document.createElement('div');
    row.className = 'range-row';
    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'range-input';
    input.min = '0';
    input.max = String(RANGE_MAX);
    input.step = '0.01';
    input.setAttribute('aria-label', 'Time in seconds');
    const readout = document.createElement('output');
    readout.className = 'range-val mono';
    row.append(input, readout);
    field.append(legend, row);

    const clockField = document.createElement('fieldset');
    clockField.className = 'ctl';
    clockField.dataset.control = 'clock';
    const clockLegend = document.createElement('legend');
    clockLegend.textContent = 'Clock';
    const group = document.createElement('div');
    group.className = 'seg';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'btn seg-btn';
    group.append(toggle);
    clockField.append(clockLegend, group);

    const note = document.createElement('p');
    note.className = 'sdk-note';
    note.textContent =
      'fps is set when the blub is created and only caps the auto clock, so there is no live control for it.';

    slot.append(field, clockField, note);

    // The range covers 0..the moment the reader paused, so pausing after a long
    // read still leaves the whole timeline reachable.
    const widen = (value) => {
      input.max = String(Math.max(RANGE_MAX, Math.ceil(value)));
    };

    input.addEventListener('input', () => {
      const value = Number(input.value);
      if (store.get().clockPaused) {
        store.set({ clockTime: value });
      } else {
        widen(blub.time);
        store.set({ clockPaused: true, clockTime: value });
      }
    });

    toggle.addEventListener('click', () => {
      if (store.get().clockPaused) {
        store.set({ clockPaused: false });
      } else {
        widen(blub.time);
        store.set({ clockPaused: true, clockTime: round(blub.time) });
      }
    });

    const sync = () => {
      const state = store.get();
      const value = String(state.clockTime);
      if (input.value !== value) input.value = value;
      readout.textContent = `${state.clockTime.toFixed(2)} s`;
      toggle.textContent = state.clockPaused ? 'Resume' : 'Pause';
    };
    store.subscribe(sync);
    sync();

    // A pause is a scrub tool, not a lock on the rest of the page. If a reader
    // changes another section (for example after jumping away), resume.
    let last = store.get();
    store.subscribe((state) => {
      const otherChanged = state.clockPaused
        && Object.keys(state).some((key) => key !== 'clockPaused'
          && key !== 'clockTime'
          && JSON.stringify(state[key]) !== JSON.stringify(last[key]));
      last = state;
      if (otherChanged) store.set({ clockPaused: false });
    });

    // Scrolling on must not leave a frozen blub. Resuming goes through the store,
    // so the apply path records blub.resume() like every other one-shot call.
    if (typeof IntersectionObserver === 'function') {
      let seen = false;
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) seen = true;
            else if (seen) {
              seen = false;
              if (store.get().clockPaused) store.set({ clockPaused: false });
            }
          }
        },
        { threshold: 0 },
      );
      observer.observe(el);
    }
  },
  snippet: (state, context) =>
    composeSnippet({
      ...context,
      own: [...context.own, 'clock', 'fps'],
      options: [
        ...context.options,
        { key: 'clock', value: 'manual', keys: [] },
        { key: 'fps', value: FPS, keys: [] },
      ],
      calls: [
        { method: 'render', args: [state.clockTime], keys: ['clockTime'] },
        { method: 'tick', args: [1 / 60], display: ['1 / 60'], keys: [] },
      ],
    }),
};
