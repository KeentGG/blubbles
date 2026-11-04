// Live blub for the simple content pages.
import { createBlub } from '/dist/index.js';

const art = document.getElementById('art');
if (art) {
  const { shape, face, color } = art.dataset;
  const blub = createBlub(art, { shape, face, color, size: art.clientWidth || 240 });
  if (!matchMedia('(pointer: coarse)').matches) blub.follow('pointer');
}
