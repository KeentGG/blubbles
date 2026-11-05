import { ACTIONS, COLORS, FACES, STATUSES } from '/dist/index.js';
import { composeSnippet, formatValue } from '../codegen.js';

const PRESETS = [
  { value: 'newNotification', label: 'Notification' },
  { value: 'success', label: 'Success' },
  { value: 'error', label: 'Error' },
  { value: 'greeting', label: 'Greeting' },
  { value: 'thinkingDone', label: 'Thinking done' },
];
const BEAT_KEYS = ['face', 'color', 'wait', 'play', 'status'];
const HEX = /^#[0-9a-f]{6}$/i;
const DEFAULT_CHAIN = [
  { face: 'surprised' },
  { wait: 0.5 },
  { play: 'wink' },
];

const beatJson = (beat) =>
  `{ ${Object.entries(beat).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(', ')} }`;
const chainJson = (beats) => `[\n${beats.map((beat) => `  ${beatJson(beat)}`).join(',\n')}\n]`;

let storeRef = null;
let chainValid = true;
let setMomentStatus = () => {};

const prettyName = (name) => (name === 'inline' ? 'Chain' : name);

function describe(beat, index) {
  if (beat === null || typeof beat !== 'object' || Array.isArray(beat)) {
    throw new Error(`Beat ${index + 1} must be an object.`);
  }
  const keys = Object.keys(beat);
  if (keys.length === 0) throw new Error(`Beat ${index + 1} needs face, color, wait, play or status.`);
  for (const key of keys) {
    if (!BEAT_KEYS.includes(key)) {
      throw new Error(`Beat ${index + 1}: unknown "${key}". Use face, color, wait, play or status.`);
    }
  }
  const out = {};
  if ('face' in beat) {
    if (!FACES.includes(beat.face)) throw new Error(`Beat ${index + 1}: unknown face "${beat.face}".`);
    out.face = beat.face;
  }
  if ('color' in beat) {
    if (typeof beat.color !== 'string' || (!COLORS[beat.color] && !HEX.test(beat.color))) {
      throw new Error(`Beat ${index + 1}: colour must be a named colour or #rrggbb.`);
    }
    out.color = beat.color;
  }
  if ('wait' in beat) {
    if (typeof beat.wait !== 'number' || !Number.isFinite(beat.wait) || beat.wait < 0) {
      throw new Error(`Beat ${index + 1}: wait must be a number of seconds.`);
    }
    out.wait = beat.wait;
  }
  if ('play' in beat) {
    if (!ACTIONS.includes(beat.play)) throw new Error(`Beat ${index + 1}: unknown action "${beat.play}".`);
    out.play = beat.play;
  }
  if ('status' in beat) {
    if (!STATUSES.includes(beat.status)) throw new Error(`Beat ${index + 1}: unknown status "${beat.status}".`);
    out.status = beat.status;
  }
  return out;
}

function parseChain(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Use a JSON list of beats, such as [{"face":"happy"},{"wait":0.4}].');
  }
  if (!Array.isArray(raw)) throw new Error('The chain must be a JSON list of beats.');
  if (raw.length === 0) throw new Error('Add at least one beat.');
  return raw.map(describe);
}

const presetArgs = (name) => (name === 'greeting' ? [name, {}, { restore: true }] : [name]);
const presetCall = (name) => ({
  method: 'run',
  args: presetArgs(name),
  await: true,
  keys: ['preset'],
});

function runPreset(name, call) {
  storeRef.set({ preset: name });
  return call(presetCall(name));
}

function chainLine(beats) {
  return `blub.moment()${beats.map((beat) => beatLine(beat)).join('')}.run({ restore: 'all' })`;
}

function runChain(call) {
  if (!chainValid) return null;
  const beats = storeRef.get().chain;
  const builder = call({ method: 'moment', args: [], text: chainLine(beats) });
  for (const beat of beats) builder.do(beat);
  return builder.run({ restore: 'all' });
}

function runDefined(call) {
  if (!chainValid) return null;
  const beats = storeRef.get().chain;
  call({ method: 'define', args: ['hello', beats] });
  return call({ method: 'run', args: ['hello'] });
}

function runStop(call) {
  return call({ method: 'stop', args: [] });
}

function beatLine(beat) {
  const keys = Object.keys(beat);
  if (keys.length > 1) return `.do(${formatValue(beat, 0)})`;
  const key = keys[0];
  return `.${key}(${formatValue(beat[key], 0)})`;
}

function chainText(beats) {
  const lines = ['await blub.moment()'];
  for (const beat of beats) lines.push(`  ${beatLine(beat)}`);
  lines.push("  .run({ restore: 'all' });");
  return lines.join('\n');
}

function defineText(beats) {
  return `blub.define('hello', ${formatValue(beats, 0)});\n\nawait blub.run('hello');`;
}

function composeTail(context, tail) {
  const base = composeSnippet({ ...context, calls: [] });
  const head = `${base.text.replace(/\n$/, '')}\n\n`;
  const text = `${head}${tail}\n`;
  return {
    text,
    spans: [...base.spans, { keys: ['chain'], start: head.length, end: text.length }],
  };
}

function setupMoment({ slot, store, blub, call }) {
  storeRef = store;
  const panel = document.createElement('div');
  panel.className = 'moment-panel';

  const label = document.createElement('label');
  label.className = 'chain-edit';
  const labelText = document.createElement('span');
  labelText.textContent = 'Chain beats (JSON)';
  const editor = document.createElement('textarea');
  editor.className = 'chain-input';
  editor.spellcheck = false;
  editor.rows = 5;
  editor.value = chainJson(store.get().chain);
  label.append(labelText, editor);

  const hint = document.createElement('p');
  hint.className = 'moment-hint';
  hint.textContent = "This chain restores with restore: 'all'. Without it, a face or colour beat would stay after the moment.";

  const error = document.createElement('p');
  error.className = 'field-error';
  error.setAttribute('role', 'status');
  error.hidden = true;

  const actions = document.createElement('div');
  actions.className = 'seg moment-actions';
  for (const [action, text, run] of [
    ['run-chain', 'Run chain', () => runChain(call)],
    ['define-run', 'Define hello and run', () => runDefined(call)],
    ['stop', 'Stop', () => runStop(call)],
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn seg-btn';
    button.dataset.action = action;
    button.textContent = text;
    button.addEventListener('click', run);
    actions.append(button);
  }

  const status = document.createElement('p');
  status.className = 'moment-status mono';
  status.setAttribute('role', 'status');
  status.textContent = 'Idle';

  panel.append(label, hint, error, actions, status);
  slot.append(panel);
  setMomentStatus = (text) => { status.textContent = text; };

  editor.addEventListener('input', () => {
    try {
      const beats = parseChain(editor.value);
      chainValid = true;
      error.hidden = true;
      error.textContent = '';
      store.set({ chain: beats });
    } catch (issue) {
      chainValid = false;
      error.textContent = issue.message;
      error.hidden = false;
    }
  });

  store.subscribe((state, previous, meta) => {
    if (!meta?.reset) return;
    editor.value = chainJson(state.chain);
    chainValid = true;
    error.hidden = true;
    error.textContent = '';
    setMomentStatus('Idle');
  });

  blub.on('moment:start', ({ name }) => setMomentStatus(`Running: ${prettyName(name)}`));
  blub.on('moment:beat', ({ name, index }) => setMomentStatus(`Running: ${prettyName(name)} · beat ${index + 1}`));
  blub.on('moment:end', ({ name, status: result }) => {
    setMomentStatus(`${result === 'completed' ? 'Done' : 'Stopped'}: ${prettyName(name)}`);
  });
}

export const moments = {
  id: 'moments',
  short: 'Script a moment',
  title: 'Script a moment',
  lede: 'Run a built-in moment, edit a small chain, or give the chain a name with define.',
  defaults: { chain: DEFAULT_CHAIN, preset: 'success' },
  create: () => ({}),
  controls: () => [
    {
      id: 'presets',
      type: 'action',
      legend: 'Built-in moments',
      options: PRESETS,
      run: (name, { call }) => runPreset(name, call),
    },
  ],
  snippets: (state, context) => {
    const preset = state.preset ?? 'success';
    const beats = state.chain?.length ? state.chain : DEFAULT_CHAIN;
    return [
      { label: 'Preset', ...composeSnippet({ ...context, calls: [presetCall(preset)] }) },
      { label: 'Chain', ...composeTail(context, chainText(beats)) },
      { label: 'Define', ...composeTail(context, defineText(beats)) },
    ];
  },
  setup: setupMoment,
};
