// The SDK page: one registry of sections, one store, one live blub, one code path.
import { createBlub } from '/dist/index.js';
import { formatCall } from './sdk/codegen.js';
import { createControls } from './sdk/controls.js';
import { SECTIONS } from './sdk/sections/index.js';
import { createStore, same } from './sdk/store.js';
import { colorHex, parseConfig, wearColors, wearOptions } from '/catalog.mjs';

const stage = document.getElementById('blub');
const callLine = document.getElementById('stage-call');
const dock = document.getElementById('dock-section');
const jump = document.getElementById('sdk-jump');
const jumpNav = document.getElementById('sdk-jump-nav');
const desktopNav = document.getElementById('sdk-nav');
const root = document.getElementById('sdk-sections');

// Every default and every createBlub option comes from the registry. The
// foundation names no shape, colour, accessory or section.
const defaults = Object.assign({}, ...SECTIONS.map((section) => section.defaults ?? {}));
const createOptions = (state) => Object.assign({}, ...SECTIONS.map((section) => section.create?.(state) ?? {}));

// A Studio-style query loads a blub. Only the five settings Studio can carry
// come from it; a missing or invalid value keeps the page default.
const search = new URLSearchParams(location.search);
const parsed = parseConfig(location.search);
const initial = { ...defaults };
if (search.has('shape')) initial.shape = parsed.shape;
if (search.has('face')) initial.face = parsed.face;
if (search.has('color')) initial.color = parsed.color;
if (search.has('finish')) initial.finish = parsed.finish;
if (search.has('wear') || search.has('tone') || search.has('tones')) {
  initial.accessories = wearColors(parsed);
}

const blub = createBlub(stage, { ...createOptions(initial), size: 320 });
if (!matchMedia('(pointer: coarse)').matches) blub.follow('pointer');
callLine.textContent = "createBlub('#blub')";

const store = createStore(initial, defaults);
const instances = [];
const setups = [];

function buildSnippet(sectionId, data, index) {
  const figure = document.createElement('div');
  figure.className = 'snippet';
  figure.dataset.snippet = `${sectionId}-${index}`;

  const head = document.createElement('div');
  head.className = 'snippet-head';
  const label = document.createElement('span');
  label.textContent = data.label;
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn copy';
  copy.dataset.copy = '';
  copy.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-copy"/></svg><span>Copy</span>';
  head.append(label, copy);

  const pre = document.createElement('pre');
  pre.className = 'code';
  pre.tabIndex = 0;
  const code = document.createElement('code');
  pre.append(code);

  figure.append(head, pre);
  return { figure, code, copy };
}

function renderCode(target, data, changed) {
  const nodes = [];
  let at = 0;
  const spans = [...data.spans].sort((a, b) => a.start - b.start);
  for (const span of spans) {
    if (span.start > at) nodes.push(document.createTextNode(data.text.slice(at, span.start)));
    const token = document.createElement('span');
    token.className = 'tok';
    token.textContent = data.text.slice(span.start, span.end);
    if (span.keys.some((key) => changed.has(key))) token.classList.add('is-fresh');
    nodes.push(token);
    at = span.end;
  }
  if (at < data.text.length) nodes.push(document.createTextNode(data.text.slice(at)));
  target.replaceChildren(...nodes);

  const fresh = [...target.querySelectorAll('.is-fresh')];
  if (fresh.length) {
    setTimeout(() => {
      for (const token of fresh) token.classList.remove('is-fresh');
    }, 700);
  }
}

function snippetContext(section, state) {
  const options = Object.entries(createOptions(state)).map(([key, value]) => ({
    key,
    value,
    keys: [key],
  }));
  return {
    options,
    own: Object.keys(section.create?.(state) ?? {}),
    defaults,
    calls: section.calls?.(state) ?? [],
  };
}

function snippetsFor(section, state) {
  const context = snippetContext(section, state);
  if (section.snippets) return section.snippets(state, context);
  if (section.snippet) return [{ label: 'JavaScript', ...section.snippet(state, context) }];
  return [];
}

function changedKeys(previous, next) {
  const changed = new Set();
  if (!previous) return changed;
  for (const key of Object.keys(defaults)) {
    if (!same(previous[key], next[key])) changed.add(key);
  }
  return changed;
}

// The one route for a call a reader should see: it runs on the live blub,
// records exactly that call and hands back the SDK's own result.
function call(descriptor) {
  const method = blub[descriptor.method];
  if (typeof method !== 'function') throw new TypeError(`The page has no blub.${descriptor.method}() to call.`);
  const result = method.apply(blub, descriptor.args);
  callLine.textContent = descriptor.text ?? formatCall(descriptor, { pretty: false });
  return result;
}

function applyChanges(state, previous, changed) {
  for (const section of SECTIONS) {
    const keys = Object.keys(section.defaults ?? {});
    if (!keys.some((key) => changed.has(key))) continue;
    const calls = section.apply?.(state, previous, changed);
    if (!calls) continue;
    for (const descriptor of Array.isArray(calls) ? calls : [calls]) call(descriptor);
  }
}

for (const [index, section] of SECTIONS.entries()) {
  const el = document.createElement('section');
  el.className = section.hero ? 'cell sdk-section sdk-hero' : 'cell sdk-section';
  el.id = `sdk-${section.id}`;
  el.dataset.section = section.id;

  if (index > 0) {
    const number = document.createElement('p');
    number.className = 'section-no mono';
    number.textContent = String(index).padStart(2, '0');
    el.append(number);
  }

  const heading = document.createElement(section.hero ? 'h1' : 'h2');
  heading.textContent = section.title;
  el.append(heading);

  const lede = document.createElement('p');
  lede.className = section.hero ? 'lede' : 'section-lede';
  lede.textContent = section.lede;
  el.append(lede);

  const controlsHost = document.createElement('div');
  controlsHost.className = 'controls';
  el.append(controlsHost);

  // A section that needs its own widget (an event log, a JSON box, a scrubber)
  // gets one empty slot; the foundation itself stays unaware of it.
  const extraHost = document.createElement('div');
  extraHost.className = 'section-extra';
  el.append(extraHost);

  const snippetsHost = document.createElement('div');
  snippetsHost.className = 'snippets';
  const snippets = snippetsFor(section, store.get()).map((data, snippetIndex) => {
    const built = buildSnippet(section.id, data, snippetIndex);
    snippetsHost.append(built.figure);
    return built;
  });
  el.append(snippetsHost);

  root.append(el);
  setups.push({ section, context: { el, slot: extraHost, stage, store, blub, call, defaults } });

  instances.push({
    section,
    index,
    el,
    controls: createControls(controlsHost, {
      getState: store.get,
      onChange: (patch) => store.set(patch),
      call,
    }),
    snippetsHost,
    snippets,
  });
}

function render(state, changed) {
  for (const instance of instances) {
    instance.controls.update(instance.section.controls(state, { call, getState: store.get, defaults }), state);
    const snippets = snippetsFor(instance.section, state);
    if (snippets.length !== instance.snippets.length) {
      instance.snippetsHost.replaceChildren();
      instance.snippets = snippets.map((data, index) => {
        const built = buildSnippet(instance.section.id, data, index);
        instance.snippetsHost.append(built.figure);
        return built;
      });
    }
    snippets.forEach((data, index) => renderCode(instance.snippets[index].code, data, changed));
  }
}

render(store.get(), new Set());

store.subscribe((state, previous) => {
  const changed = changedKeys(previous, state);
  applyChanges(state, previous, changed);
  render(state, changed);
});

// A section's own widget goes live once the store and the blub are wired.
for (const { section, context } of setups) section.setup?.(context);

// ---------- Studio-style query ----------
function pageQuery(state) {
  const query = new URLSearchParams();
  if (state.shape !== defaults.shape) query.set('shape', state.shape);
  if (state.face !== defaults.face) query.set('face', state.face);
  if (state.color !== defaults.color) {
    query.set('color', state.color.startsWith('#') ? state.color.slice(1) : state.color);
  }
  if (state.finish !== defaults.finish) query.set('finish', state.finish);
  const wear = state.accessories.map((item) => item.id);
  if (wear.length) query.set('wear', wear.join(','));
  const tones = [];
  for (const item of state.accessories) {
    if (!item.color) continue;
    const slot = wearOptions.find((option) => option.id === item.id)?.slot;
    const hex = item.color.startsWith('#') ? item.color : colorHex(item.color);
    if (slot && hex) tones.push(`${item.id}:${hex.slice(1)}`);
  }
  if (tones.length) query.set('tones', tones.join(','));
  const value = query.toString();
  return value ? `?${value}` : '';
}

let lastUrlKey = null;
function syncUrl(state) {
  const key = JSON.stringify([state.shape, state.face, state.color, state.finish, state.accessories]);
  if (key === lastUrlKey) return;
  lastUrlKey = key;
  const url = `${location.pathname}${pageQuery(state)}${location.hash}`;
  const current = `${location.pathname}${location.search}${location.hash}`;
  if (url !== current) history.replaceState(history.state, '', url);
}
store.subscribe(syncUrl);
syncUrl(store.get());

// ---------- section navigation ----------
function buildNav(container) {
  const list = document.createElement('ol');
  list.className = 'nav-list';
  for (const [index, section] of SECTIONS.entries()) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = `#sdk-${section.id}`;
    link.dataset.nav = section.id;
    const number = document.createElement('span');
    number.className = 'nav-no mono';
    number.textContent = String(index).padStart(2, '0');
    const name = document.createElement('span');
    name.textContent = section.short ?? section.title;
    link.append(number, name);
    item.append(link);
    list.append(item);
  }
  container.replaceChildren(list);
}
buildNav(desktopNav);
buildNav(jumpNav);

let currentId = null;
function setCurrent(id) {
  const instance = instances.find((item) => item.section.id === id);
  if (!instance || id === currentId) return;
  currentId = id;
  for (const link of document.querySelectorAll('[data-nav]')) {
    if (link.dataset.nav === id) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
  dock.textContent = `${String(instance.index).padStart(2, '0')} · ${instance.section.short ?? instance.section.title}`;
}

// The section whose top has passed the reading line is the current one.
function updateCurrent() {
  const line = innerWidth <= 960 ? 140 : innerHeight * 0.35;
  let current = instances[0];
  for (const instance of instances) {
    if (instance.el.getBoundingClientRect().top <= line) current = instance;
  }
  setCurrent(current.section.id);
}
let currentQueued = false;
function queueCurrent() {
  if (currentQueued) return;
  currentQueued = true;
  requestAnimationFrame(() => {
    currentQueued = false;
    updateCurrent();
  });
}
window.addEventListener('scroll', queueCurrent, { passive: true });
window.addEventListener('resize', queueCurrent);
updateCurrent();

function revealHash() {
  if (!location.hash) return;
  const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (!target?.dataset.section) return;
  requestAnimationFrame(() => {
    target.scrollIntoView({ block: 'start' });
    updateCurrent();
  });
}
window.addEventListener('hashchange', revealHash);
revealHash();

jump.addEventListener('toggle', (event) => {
  dock.setAttribute('aria-expanded', event.newState === 'open' ? 'true' : 'false');
  if (event.newState === 'open') requestAnimationFrame(() => jumpNav.querySelector('a')?.focus());
});
jumpNav.addEventListener('click', (event) => {
  if (event.target.closest('a')) jump.hidePopover?.();
});

// Copy the code exactly as shown, including the values in the live snippet.
async function copyText(text, button) {
  const label = button.querySelector('span');
  try {
    await navigator.clipboard.writeText(text);
    label.textContent = 'Copied';
  } catch {
    label.textContent = 'Select it';
  }
  setTimeout(() => {
    label.textContent = 'Copy';
  }, 1600);
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-copy]');
  if (!button) return;
  const snippet = button.closest('.snippet');
  const code = snippet?.querySelector('.code')?.textContent ?? '';
  copyText(code, button);
});

// A small, read-only handle so browser checks can compare the live blub, the
// recorded call and the code.
window.__sdkPage = Object.freeze({ blub, store, lastCall: () => callLine.textContent });
