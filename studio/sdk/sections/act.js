import { ACTIONS, STATUSES } from '/dist/index.js';
import { composeSnippet } from '../codegen.js';
import { label } from '../options.js';

const statusOptions = STATUSES.map((value) => ({ value, label: label(value) }));
const actionOptions = ACTIONS.map((value) => ({ value, label: label(value) }));

let storeRef = null;
let blubRef = null;
let refreshQueue = () => {};
let waiting = [];
let tokenSeq = 0;

function playAction(action, call, getState) {
  const interrupt = Boolean(getState().interrupt);
  const queued = !interrupt && blubRef.state.action !== null;
  if (interrupt) waiting = [];
  const token = { id: (tokenSeq += 1), action };
  if (queued) waiting.push(token);
  const args = interrupt ? [action, { interrupt: true }] : [action];
  const result = call({ method: 'play', args });
  storeRef.set({ lastAction: { action, interrupt } });
  result.then(() => {
    const at = waiting.indexOf(token);
    if (at >= 0) waiting.splice(at, 1);
    refreshQueue();
  });
  refreshQueue();
  return result;
}

function setupQueue({ slot, store, blub }) {
  storeRef = store;
  blubRef = blub;
  const panel = document.createElement('div');
  panel.className = 'act-queue';
  const now = document.createElement('p');
  now.className = 'act-now mono';
  now.dataset.now = '';
  const next = document.createElement('p');
  next.className = 'act-next mono';
  next.dataset.next = '';
  const hint = document.createElement('p');
  hint.className = 'act-hint';
  hint.textContent = 'Press a few actions quickly: the first plays and the rest wait. Interrupt cuts in.';
  panel.append(now, next, hint);
  slot.append(panel);

  const paint = () => {
    const state = blub.state;
    now.textContent = state.action ? `Playing ${state.action}` : `Resting · ${state.status}`;
    next.textContent = waiting.length
      ? `Waiting: ${waiting.map((item) => item.action).join(', ')}`
      : 'Waiting: none';
  };
  refreshQueue = paint;
  blub.on('change', paint);
  blub.on('action:end', () => {
    if (waiting.length > 0 && waiting[0].action === blub.state.action) waiting.shift();
    paint();
  });
  blub.on('status:change', () => {
    waiting = [];
    paint();
  });
  paint();
}

export const act = {
  id: 'act',
  short: 'Make it act',
  title: 'Make it act',
  lede: 'Play an action once, or hold a status. Press several actions to see the queue, then cut in.',
  defaults: { status: 'idle', interrupt: false, lastAction: null },
  create: (state) => ({ status: state.status }),
  apply: (state, previous, changed) => (
    changed.has('status') ? { method: 'status', args: [state.status] } : null
  ),
  controls: () => [
    {
      id: 'actions',
      type: 'action',
      legend: 'Actions',
      options: actionOptions,
      run: (action, { call, getState }) => playAction(action, call, getState),
    },
    {
      id: 'status',
      type: 'segments',
      legend: 'Status',
      options: statusOptions,
      value: (state) => state.status,
      patch: (value) => ({ status: value }),
    },
    {
      id: 'interrupt',
      type: 'toggle',
      legend: 'Interrupt',
      label: 'Cut in',
      value: (state) => state.interrupt,
      patch: (value) => ({ interrupt: value }),
    },
  ],
  snippet: (state, context) => {
    const last = state.lastAction ?? { action: 'wink', interrupt: false };
    const calls = [{
      method: 'play',
      args: last.interrupt ? [last.action, { interrupt: true }] : [last.action],
      await: true,
      keys: ['lastAction'],
    }];
    return composeSnippet({ ...context, calls });
  },
  setup: setupQueue,
};
