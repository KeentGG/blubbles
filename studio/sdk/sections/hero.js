import { INSTALL, firstSnippet } from '../codegen.js';

export const hero = {
  id: 'hero',
  short: 'Start',
  title: 'Put a blub in your app.',
  lede: 'One function, zero dependencies. It breathes, blinks, follows the cursor, and takes commands from anywhere.',
  hero: true,
  defaults: {},
  create: () => ({}),
  controls: () => [],
  snippets: () => [
    { label: 'Terminal', ...INSTALL },
    { label: 'HTML', text: '<div id="blub"></div>', spans: [] },
    { label: 'JavaScript', ...firstSnippet() },
  ],
};
