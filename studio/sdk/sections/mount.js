import { FACES, SHAPES } from '/dist/index.js';
import { composeSnippet } from '../codegen.js';
import { label, namedColours } from '../options.js';

const defaults = { shape: 'circle', face: 'happy', color: 'blue', finish: 'clay' };
// Colour is applied by Change it smoothly, which owns the chosen duration, so a
// colour change makes exactly one blub.set call across the whole page.
const keys = ['shape', 'face', 'finish'];

export const mount = {
  id: 'mount',
  short: 'Mount it',
  title: 'Mount it',
  lede: 'Give it a body, a face, a colour and a finish. Change one and the code below changes with it.',
  defaults,
  create: (state) => ({
    shape: state.shape,
    face: state.face,
    color: state.color,
    finish: state.finish,
  }),
  apply: (state, previous, changed) => {
    const patch = {};
    for (const key of keys) if (changed.has(key)) patch[key] = state[key];
    return Object.keys(patch).length > 0 ? { method: 'set', args: [patch] } : null;
  },
  controls: () => [
    {
      id: 'shape',
      type: 'segments',
      legend: 'Shape',
      options: SHAPES.map((value) => ({ value, label: label(value) })),
      value: (state) => state.shape,
      patch: (value) => ({ shape: value }),
    },
    {
      id: 'face',
      type: 'segments',
      legend: 'Face',
      options: FACES.map((value) => ({ value, label: label(value) })),
      value: (state) => state.face,
      patch: (value) => ({ face: value }),
    },
    {
      id: 'color',
      type: 'color',
      legend: 'Colour',
      named: namedColours,
      value: (state) => state.color,
      patch: (value) => ({ color: value }),
    },
    {
      id: 'finish',
      type: 'segments',
      legend: 'Finish',
      options: [
        { value: 'clay', label: 'Clay' },
        { value: 'flat', label: 'Flat' },
      ],
      value: (state) => state.finish,
      patch: (value) => ({ finish: value }),
    },
  ],
  snippet: (state, context) => composeSnippet(context),
};
