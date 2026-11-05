// Palette and the paper/ink contrast rule. Kept apart from the SVG string renderer
// so the browser entry does not pull in the XML builders.
import { mixHex } from './math/index.js';

export const PAPER = '#0a0a0c';
export const INK = '#0a0a0c';
export const CREAM = '#ffffff';
export const NOTIF_BLUE = '#2496e8';

const lum = (hex: string): number => {
  const value = parseInt(hex.slice(1), 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((x) => {
    const s = x / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
};

/**
 * The fill under the body. On pale bodies a dark underfill shows as a thin rim round the
 * edge, so it takes a deeper tone of the body instead. Other bodies match their eyes.
 */
export function autoPaper(body: string): string {
  const eye = autoEye(body);
  return eye === INK ? mixHex(body, INK, 0.3) : eye;
}

/** Eye = the paper cut-out. For transparent avatars we pick contrast against the body. */
export function autoEye(body: string): string {
  return lum(body) < 0.42 ? '#ffffff' : INK;
}

// These twelve keep the full highlight, so they draw exactly as they always have.
const FULL_HIGHLIGHT = new Set([
  '#0a0a0c', '#8b5e3c', '#e8483f', '#f08a24', '#f0b429', '#3ecf8e',
  '#2fbfa0', '#3b93f0', '#8b5cf6', '#e152b0', '#a3a3a3', '#f1efe9',
]);

/** Dark bodies turn milky under the full clay highlight, so it eases off below this. */
const DARK_BODY = 0.25;

/** How much of the clay highlight a body colour takes, 0.4 to 1. */
export function clayHighlightScale(body: string): number {
  if (FULL_HIGHLIGHT.has(body.toLowerCase())) return 1;
  return Math.min(1, 0.4 + (0.6 * lum(body)) / DARK_BODY);
}
