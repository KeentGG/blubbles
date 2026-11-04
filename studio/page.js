// Live blub for the simple content pages.
import { createBlub } from '/dist/index.js';

const art = document.getElementById('art');
if (art) {
  const { shape, face, color } = art.dataset;
  const blub = createBlub(art, { shape, face, color, size: art.clientWidth || 240 });
  if (!matchMedia('(pointer: coarse)').matches) blub.follow('pointer');
}

// Each snippet's one action: copy it.
for (const btn of document.querySelectorAll('[data-copy]')) {
  btn.addEventListener('click', async () => {
    const code = btn.closest('.snippet').querySelector('pre').textContent;
    const label = btn.querySelector('span');
    try {
      await navigator.clipboard.writeText(code);
      label.textContent = 'Copied';
    } catch {
      label.textContent = 'Select it';
    }
    setTimeout(() => { label.textContent = 'Copy'; }, 1600);
  });
}
