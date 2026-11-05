// Shared label and colour-list helpers for the section files.
import { COLORS } from '/dist/index.js';

export const label = (id) => (id === 'bowtie' ? 'Bow tie' : id.charAt(0).toUpperCase() + id.slice(1));

export const namedColours = Object.entries(COLORS).map(([value, hex]) => ({
  value,
  label: label(value),
  hex,
}));
