// Section 10: listen to the blub's events and show the lifecycle calls.
import { composeSnippet } from '../codegen.js';

// The event names from BlubEvents in src/blub.ts. The page listens to all of
// them; the snippet shows the same subscriptions.
const EVENTS = [
  'action:end',
  'status:change',
  'follow:enter',
  'follow:leave',
  'follow:target',
  'moment:start',
  'moment:beat',
  'moment:end',
  'change',
];

const CLEANUP = `import { createBlub } from 'blubbles';

const controller = new AbortController();
const blub = createBlub('#blub', { signal: controller.signal });

const off = blub.on('change', (event) => console.log(event), { signal: controller.signal });

// Later, when the host element goes away, either one cleans up:
blub.destroy();        // stops the clock, removes listeners and the SVG
// controller.abort(); // the same, when the signal aborts
`;

function detail(name, event) {
  switch (name) {
    case 'action:end':
      return event.interrupted ? `${event.action} · interrupted` : event.action;
    case 'status:change':
      return `${event.previous} → ${event.status}`;
    case 'follow:enter':
      return 'entered';
    case 'follow:leave':
      return 'left';
    case 'follow:target':
      return `${event.from ?? 'none'} → ${event.to ?? 'none'}`;
    case 'moment:start':
      return event.name;
    case 'moment:beat':
      return `${event.name} · beat ${event.index + 1}`;
    case 'moment:end':
      return `${event.name} · ${event.status}`;
    default:
      return '';
  }
}

export const listen = {
  id: 'listen',
  short: 'Listen and clean up',
  title: 'Listen and clean up',
  lede: 'Action, status, change and follow events arrive here as you use the page; a change row names what moved. Listen to the ones your app needs, and clean up when the blub goes away.',
  defaults: {},
  create: () => ({}),
  apply: () => null,
  controls: () => [],
  calls: () =>
    EVENTS.map((event) => ({
      method: 'on',
      args: [],
      display: [`'${event}'`, '(event) => console.log(event)'],
    })),
  snippets: (state, context) => [
    { label: 'JavaScript', ...composeSnippet(context) },
    { label: 'Clean up', text: CLEANUP, spans: [] },
  ],
  setup({ slot, blub, store }) {
    const box = document.createElement('div');
    box.className = 'event-box';

    const head = document.createElement('div');
    head.className = 'event-head';
    const title = document.createElement('p');
    title.className = 'event-title mono';
    title.textContent = 'Live events';
    const hint = document.createElement('span');
    hint.className = 'event-hint mono';
    hint.textContent = 'newest first';
    head.append(title, hint);

    const list = document.createElement('ol');
    list.className = 'event-log';
    list.tabIndex = 0;
    list.setAttribute('aria-label', 'Live blub events');
    // New rows are not announced; the reader can read the list when they choose.
    list.setAttribute('aria-live', 'off');

    const empty = document.createElement('p');
    empty.className = 'event-empty';
    empty.textContent = 'Nothing yet. Change something above.';

    box.append(head, list, empty);
    slot.append(box);

    function add(name, text) {
      if (!text) return;
      empty.hidden = true;
      const row = document.createElement('li');
      row.className = 'event-row';
      const key = document.createElement('span');
      key.className = 'event-name mono';
      key.textContent = name;
      const value = document.createElement('span');
      value.className = 'event-detail mono';
      value.textContent = text;
      row.append(key, value);
      list.prepend(row);
      while (list.children.length > 50) list.lastElementChild.remove();
    }

    // A change row names what moved. The page's own set and a sent set can emit
    // several identical snapshots in one interaction; the row is the state, so
    // a snapshot with no difference adds no row.
    let lastChange = null;
    function changeText(event) {
      const parts = [];
      if (lastChange === null) {
        parts.push(`${event.shape} · ${event.face} · ${event.color} · ${event.status}`);
        if (event.action !== null) parts.push(`action ${event.action}`);
      } else {
        if (event.shape !== lastChange.shape) parts.push(`shape ${event.shape}`);
        if (event.face !== lastChange.face) parts.push(`face ${event.face}`);
        if (event.color !== lastChange.color) parts.push(`color ${event.color}`);
        if (event.finish !== lastChange.finish) parts.push(`finish ${event.finish}`);
        if (JSON.stringify(event.accessories) !== JSON.stringify(lastChange.accessories)) {
          const worn = event.accessories.map((item) => item.id).join(' + ');
          parts.push(`accessories ${worn || 'none'}`);
        }
        if (event.status !== lastChange.status) parts.push(`status ${event.status}`);
        if (event.action !== lastChange.action) parts.push(`action ${event.action ?? 'none'}`);
      }
      lastChange = event;
      return parts.join(' · ');
    }

    for (const name of EVENTS) {
      blub.on(name, (event) => {
        if (name === 'change') add(name, changeText(event));
        else add(name, detail(name, event));
      });
    }

    store.subscribe((state, previous, meta) => {
      if (!meta?.reset) return;
      list.replaceChildren();
      empty.hidden = false;
      lastChange = null;
    });

    const note = document.createElement('p');
    note.className = 'listen-note';
    note.append('This page keeps its one blub. ');
    const destroy = document.createElement('code');
    destroy.textContent = 'destroy()';
    const signal = document.createElement('code');
    signal.textContent = 'signal';
    note.append(
      destroy,
      ' stops the clock, removes every listener and the SVG; ',
      signal,
      ' does the same when it aborts.',
    );
    slot.append(note);
  },
};
