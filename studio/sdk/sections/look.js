// Section 6: follow the pointer, or hold a look at a point on the stage.
import { composeSnippet } from '../codegen.js';

// The foundation follows the pointer on a fine pointer and leaves touch alone,
// so the section's default has to say the same thing.
const finePointer =
  typeof matchMedia === 'function' ? !matchMedia('(pointer: coarse)').matches : true;

// 0 is the page's word for the SDK's "no radius": follow anywhere.
const followArgs = (state) =>
  state.radius > 0 ? ['pointer', { radius: state.radius }] : ['pointer'];

// The Look back action is built before setup runs, so it reaches the store here.
let pageStore = null;

export const look = {
  id: 'look',
  short: 'Make it look',
  title: 'Make it look',
  lede: finePointer
    ? 'Its eyes follow the pointer by default. Set a radius to keep follow close, or click the blub to hold a look.'
    : 'Follow is off on touch. Tap the blub to hold a look, or turn follow on to track a finger or pen.',
  defaults: { follow: finePointer, radius: 0, look: undefined },
  create: () => ({}),
  apply: (state, previous, changed) => {
    const calls = [];
    if (changed.has('follow') || changed.has('radius')) {
      calls.push(state.follow
        ? { method: 'follow', args: followArgs(state) }
        : { method: 'follow', args: [null] });
    }
    // A held look is one-shot; starting over returns it to the ambient gaze.
    if (changed.has('look') && state.look === undefined) {
      calls.push({ method: 'lookAt', args: [null] });
    }
    return calls.length > 0 ? calls : null;
  },
  controls: () => [
    {
      id: 'follow',
      type: 'segments',
      legend: 'Follow the pointer',
      options: [
        { value: 'on', label: 'On' },
        { value: 'off', label: 'Off' },
      ],
      value: (state) => (state.follow ? 'on' : 'off'),
      patch: (value) => ({ follow: value === 'on', look: undefined }),
    },
    {
      id: 'radius',
      type: 'range',
      legend: 'Follow radius',
      min: 0,
      max: 600,
      step: 20,
      format: (value) => (value === 0 ? 'Anywhere' : `${value}px`),
      shown: (state) => state.follow,
      value: (state) => state.radius,
      patch: (value) => ({ radius: value }),
    },
    {
      id: 'look-back',
      type: 'action',
      legend: 'Gaze',
      options: [{ value: 'return', label: 'Look back' }],
      shown: (state) => state.look != null,
      run: (_value, { call }) => {
        pageStore?.set({ look: null });
        call({ method: 'lookAt', args: [null] });
      },
    },
  ],
  calls: (state) => {
    const calls = [
      state.follow
        ? { method: 'follow', args: followArgs(state), keys: ['follow', 'radius'] }
        : { method: 'follow', args: [null], keys: ['follow'] },
    ];
    if (state.look !== undefined) {
      calls.push({ method: 'lookAt', args: [state.look], keys: ['look'] });
    }
    return calls;
  },
  snippet: (state, context) => composeSnippet(context),
  setup({ slot, stage, store, call }) {
    pageStore = store;

    const hint = document.createElement('p');
    hint.className = 'look-hint';
    hint.textContent = finePointer
      ? 'Click the blub to look there. A look switches follow off so the gaze stays; Look back lets the eyes drift again.'
      : 'Tap the blub to look there. Look back lets the eyes drift again.';
    slot.append(hint);

    // Clicks take over from follow: stop follow first, then hold the look.
    stage.classList.add('is-lookable');
    stage.addEventListener('click', (event) => {
      const point = { x: Math.round(event.clientX), y: Math.round(event.clientY) };
      const patch = { look: point };
      if (store.get().follow) patch.follow = false;
      store.set(patch);
      call({ method: 'lookAt', args: [point] });
    });
  },
};
