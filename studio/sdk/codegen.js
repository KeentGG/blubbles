// Pure snippet and call formatting. No DOM and no SDK imports, so sections,
// the page and Node tests share one source of truth for every literal call.
import { same } from './store.js';

export const INSTALL = { text: 'npm install blubbles', spans: [] };

const IMPORT = "import { createBlub } from 'blubbles';";
const TARGET = "'#blub'";
const IDENT = /^[A-Za-z_$][\w$]*$/;

const quote = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const keyName = (key) => (IDENT.test(key) ? key : quote(key));

function inlineValue(value) {
  if (typeof value === 'string') return quote(value);
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.map(inlineValue).join(', ')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    if (entries.length === 0) return '{}';
    return `{ ${entries.map(([key, item]) => `${keyName(key)}: ${inlineValue(item)}`).join(', ')} }`;
  }
  return String(value);
}

/** Pretty-print a value when it would make a line unreadably long. */
export function formatValue(value, indent = 0) {
  const inline = inlineValue(value);
  if (typeof value !== 'object' || value === null || inline.length + indent <= 64) return inline;
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value.map((item) => `${pad}  ${formatValue(item, indent + 2)}`).join(',\n')}\n${pad}]`;
  }
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  if (entries.length === 0) return '{}';
  return `{\n${entries
    .map(([key, item]) => `${pad}  ${keyName(key)}: ${formatValue(item, indent + 2)}`)
    .join(',\n')}\n${pad}}`;
}

/**
 * One call descriptor. `args` are the values passed to the SDK; `display` can
 * override an argument's source text (for functions and signals); `keys` mark
 * the state keys whose change should tint the call in a snippet.
 */
export function formatCall(call, { pretty = true } = {}) {
  const args = call.display ?? call.args.map((value) => (pretty ? formatValue(value, 0) : inlineValue(value)));
  return `blub.${call.method}(${args.join(', ')})`;
}

function finish(pieces) {
  let text = '';
  const spans = [];
  for (const piece of pieces) {
    const start = text.length;
    text += piece.text;
    if (piece.keys?.length) spans.push({ keys: piece.keys, start, end: text.length });
  }
  return { text, spans };
}

/**
 * The one snippet composer. `options` is every section's createBlub options in
 * registry order; `own` is the set of keys this section always shows. Other
 * sections' options appear only when they differ from `defaults`. Calls run
 * after the mount, in order.
 */
export function composeSnippet({ options = [], own = [], defaults = {}, calls = [], target = TARGET } = {}) {
  const entries = options.filter(
    (entry) => own.includes(entry.key) || !(entry.key in defaults) || !same(entry.value, defaults[entry.key]),
  );
  const pieces = [{ text: `${IMPORT}\n\n` }];
  pieces.push({ text: `const blub = createBlub(${target}` });

  if (entries.length > 0) {
    pieces.push({ text: ', {\n' });
    for (const entry of entries) {
      pieces.push({ text: `  ${keyName(entry.key)}: ` });
      pieces.push({ text: formatValue(entry.value, 2), keys: entry.keys ?? [entry.key] });
      pieces.push({ text: ',\n' });
    }
    pieces.push({ text: '});' });
  } else {
    pieces.push({ text: ');' });
  }

  if (calls.length > 0) {
    pieces.push({ text: '\n\n' });
    for (const call of calls) {
      if (call.await) pieces.push({ text: 'await ' });
      pieces.push({ text: formatCall(call), keys: call.keys });
      pieces.push({ text: ';\n' });
    }
  } else {
    pieces.push({ text: '\n' });
  }

  return finish(pieces);
}

/** The hero's first runnable JavaScript snippet: just mount a blub. */
export function firstSnippet() {
  return composeSnippet();
}
