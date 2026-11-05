// Section 8: hand the blub a serialisable command, the way a websocket or an
// LLM tool call would. A set command also moves the page's controls, so the
// snippets and the live blub stay in step.
import { composeSnippet } from '../codegen.js';

const EXAMPLES = [
  { label: 'Wink', command: { type: 'play', action: 'wink' } },
  { label: 'Turn pink', command: { type: 'set', color: 'pink', face: 'excited' } },
  { label: 'Sleep', command: { type: 'status', status: 'sleeping' } },
  { label: 'Look left', command: { type: 'look', yaw: 14, pitch: -6 } },
  { label: 'Wear a hat', command: { type: 'set', accessories: ['hat'] } },
];

const TOOL_BLOCK = `const tools = [{
  type: 'function',
  function: {
    name: 'control_blub',
    description: 'Pose the avatar. Use one command per call.',
    parameters: commandSchema,
  },
}];`;

const formatCommand = (command) => JSON.stringify(command, null, 2);

// The section state the page's other controls own, mapped from a set command.
function setPatch(command) {
  const patch = {};
  if (command.shape !== undefined) patch.shape = command.shape;
  if (command.face !== undefined) patch.face = command.face;
  if (command.color !== undefined) patch.color = command.color;
  if (command.finish !== undefined) patch.finish = command.finish;
  if (command.accessories !== undefined) {
    patch.accessories = command.accessories.map((item) =>
      typeof item === 'string' ? { id: item, color: null } : { id: item.id, color: item.color ?? null },
    );
  }
  if (command.clay !== undefined) {
    if (typeof command.clay === 'number') {
      patch.clayHighlight = command.clay;
      patch.clayShadow = command.clay;
    } else {
      if (command.clay.highlight !== undefined) patch.clayHighlight = command.clay.highlight;
      if (command.clay.shadow !== undefined) patch.clayShadow = command.clay.shadow;
      if (command.clay.light?.x !== undefined) patch.lightX = command.clay.light.x;
      if (command.clay.light?.y !== undefined) patch.lightY = command.clay.light.y;
    }
  }
  if (command.eye !== undefined) patch.eye = command.eye;
  if (command.paper !== undefined) patch.paper = command.paper;
  return patch;
}

// A sent follow command moves section 6's controls too. A radius of "element"
// cannot be shown as a pixel value, so it leaves the current radius in place.
function followPatch(command, state) {
  if (command.type !== 'follow') return {};
  const follow = command.target !== null;
  const radius = typeof command.radius === 'number' ? command.radius : (state.radius ?? 0);
  return { follow, radius, look: undefined };
}

// The createBlub part is the live state; the tool block is the fixed recipe
// from the README, with commandSchema as the parameters value.
function toolSnippet(context) {
  const base = composeSnippet({ ...context, calls: [] });
  const lines = base.text.trimEnd().split('\n');
  const importLine = "import { createBlub } from 'blubbles';";
  if (lines[0] === importLine) {
    lines[0] = "import { commandSchema, createBlub } from 'blubbles';";
  } else {
    lines.unshift("import { commandSchema } from 'blubbles';");
  }
  return {
    text: `${lines.join('\n')}\n\n${TOOL_BLOCK}\n\n// Pass the arguments the model returns to blub.send().\n`,
    spans: [],
  };
}

export const drive = {
  id: 'drive',
  short: 'Drive it from anywhere',
  title: 'Drive it from anywhere',
  lede: 'The same JSON can arrive from a websocket, a remote control or an LLM tool call. Send one here and the blub on this page takes it.',
  defaults: { sent: null },
  create: () => ({}),
  apply: () => null,
  controls: () => [],
  calls: (state) =>
    state.sent === null
      ? []
      : [{ method: 'send', args: [state.sent], keys: ['sent'] }],
  snippets: (state, context) => [
    { label: 'JavaScript', ...composeSnippet(context) },
    { label: 'Tool definition', ...toolSnippet(context) },
  ],
  setup({ slot, store, call }) {
    const box = document.createElement('div');
    box.className = 'json-box';

    const label = document.createElement('label');
    label.className = 'json-label';
    label.htmlFor = 'sdk-command-json';
    label.textContent = 'Command JSON';

    const input = document.createElement('textarea');
    input.id = 'sdk-command-json';
    input.className = 'json-input mono';
    input.rows = 6;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-describedby', 'sdk-command-hint');
    input.value = formatCommand(EXAMPLES[0].command);

    const row = document.createElement('div');
    row.className = 'json-row';
    const examples = document.createElement('div');
    examples.className = 'json-examples';
    examples.setAttribute('role', 'group');
    examples.setAttribute('aria-label', 'Example commands');

    const error = document.createElement('p');
    error.className = 'field-error json-error';
    error.setAttribute('role', 'status');
    error.hidden = true;

    function setError(message) {
      error.textContent = message;
      error.hidden = message === '';
      input.setAttribute('aria-invalid', message === '' ? 'false' : 'true');
    }

    for (const example of EXAMPLES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn json-example';
      button.textContent = example.label;
      button.addEventListener('click', () => {
        input.value = formatCommand(example.command);
        setError('');
      });
      examples.append(button);
    }

    const send = document.createElement('button');
    send.type = 'button';
    send.className = 'btn json-send';
    send.textContent = 'Send';
    send.addEventListener('click', submit);

    row.append(examples, send);

    const hint = document.createElement('p');
    hint.className = 'drive-hint';
    hint.id = 'sdk-command-hint';
    hint.textContent =
      'One command per send. The tool definition below is what an LLM call passes in.';

    box.append(label, input, row, error, hint);
    slot.append(box);

    store.subscribe((state, previous, meta) => {
      if (!meta?.reset) return;
      input.value = formatCommand(EXAMPLES[0].command);
      setError('');
    });

    function submit() {
      const raw = input.value.trim();
      if (raw === '') {
        setError('Type a command first.');
        return;
      }
      let command;
      try {
        command = JSON.parse(raw);
      } catch (parseError) {
        setError(`That is not valid JSON. ${parseError.message}`);
        return;
      }
      if (Array.isArray(command)) {
        setError('Send one command at a time. The tool definition takes one command.');
        return;
      }

      // The first send validates and applies the command. If it throws, the
      // SDK has not applied anything, so the last good blub and code stay.
      try {
        call({ method: 'send', args: [command] });
      } catch (sendError) {
        setError(sendError instanceof Error ? sendError.message : String(sendError));
        return;
      }
      setError('');

      const state = store.get();
      const patch = command !== null && typeof command === 'object'
        ? (command.type === 'set' ? setPatch(command) : followPatch(command, state))
        : {};
      // A status control belongs to another section; keep it in step when it is
      // on the page. The first send already applied the status, so the second
      // send and the control's apply are both no-ops.
      const statusPatch =
        command !== null && typeof command === 'object' && command.type === 'status' && 'status' in store.get()
          ? { status: command.status }
          : {};
      const sync = { ...patch, ...statusPatch };
      if (Object.keys(sync).length > 0) {
        // Move the controls first, then record the send last so the stage line
        // is the call the reader made. A set or a status is safe to apply twice.
        store.set(sync);
        call({ method: 'send', args: [command] });
      }
      // Keep the sent command in its own update: a section that mirrors an
      // earlier store change must not erase the code tint for this call.
      store.set({ sent: command });
    }
  },
};
