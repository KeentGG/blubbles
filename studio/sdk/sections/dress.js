import { ACCESSORY_NAMES } from '/dist/index.js';
import { composeSnippet } from '../codegen.js';
import { label, namedColours } from '../options.js';

// The SDK keeps one item per slot. This is the page's grouping of that vocabulary;
// an accessory added to the package later still gets its own row instead of vanishing.
const GROUPS = [
  { id: 'head', legend: 'Head', options: ['hat'] },
  { id: 'neck', legend: 'Neck', options: ['tie', 'bowtie'] },
  { id: 'lip', legend: 'Lip', options: ['mustache'] },
];
const known = new Set(GROUPS.flatMap((group) => group.options));
for (const name of ACCESSORY_NAMES) {
  if (!known.has(name)) GROUPS.push({ id: `wear-${name}`, legend: label(name), options: [name] });
}

const wornId = (state, group) => state.accessories.find((item) => group.options.includes(item.id))?.id ?? 'none';
const worn = (state, id) => state.accessories.find((item) => item.id === id);
const withGroup = (state, group, id) => {
  const keep = state.accessories.filter((item) => !group.options.includes(item.id));
  if (id === 'none') return keep;
  const existing = state.accessories.find((item) => item.id === id);
  return [...keep, { id, color: existing?.color ?? null }];
};
const withColour = (state, id, color) =>
  state.accessories.map((item) => (item.id === id ? { ...item, color } : item));

// `null` means "pick a tone from the body"; the string form reads better in code.
const wear = (items) =>
  items.map((item) => (item.color == null ? item.id : { id: item.id, color: item.color }));

export const dress = {
  id: 'dress',
  short: 'Dress it',
  title: 'Dress it',
  lede: 'One thing on the head, one at the neck, one on the lip. Each piece can keep its own colour, or take a tone from the body.',
  defaults: { accessories: [] },
  create: (state) => ({ accessories: wear(state.accessories) }),
  apply: (state) => ({ method: 'set', args: [{ accessories: wear(state.accessories) }] }),
  controls: () => [
    ...GROUPS.map((group) => ({
      id: group.id,
      type: 'segments',
      legend: group.legend,
      options: [
        { value: 'none', label: 'None' },
        ...group.options.map((id) => ({ value: id, label: label(id) })),
      ],
      value: (state) => wornId(state, group),
      patch: (value, state) => ({ accessories: withGroup(state, group, value) }),
    })),
    ...GROUPS.flatMap((group) =>
      group.options.map((id) => ({
        id: `${id}-color`,
        type: 'color',
        legend: `${label(id)} colour`,
        named: namedColours,
        allowAuto: true,
        shown: (state) => worn(state, id) != null,
        value: (state) => worn(state, id)?.color ?? null,
        patch: (color, state) => ({ accessories: withColour(state, id, color) }),
      })),
    ),
  ],
  snippet: (state, context) => composeSnippet(context),
};
