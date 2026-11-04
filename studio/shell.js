// Shared shell for every page: nav state, theme toggle and the live logo.
import {
  BlubEngine, SHAPE_BY_ID, EXPRESSION_BY_ID, renderSampleSVG,
} from '/dist/engine-entry.js';

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch {} },
};

const page = document.body.dataset.page;
for (const a of document.querySelectorAll('.site-nav a')) {
  if (a.dataset.nav === page) a.setAttribute('aria-current', 'page');
}

const mark = document.getElementById('brand-mark');
const btn = document.getElementById('theme-toggle');
const label = document.getElementById('theme-label');

function drawLogo() {
  if (!mark) return;
  const css = getComputedStyle(document.documentElement);
  const ink = css.getPropertyValue('--ink').trim() || '#121613';
  const surface = css.getPropertyValue('--surface').trim() || '#f8f9f6';
  const b = new BlubEngine(100, 'idle', SHAPE_BY_ID.get('circle').radii, EXPRESSION_BY_ID.get('happy'));
  b.setLook({ yaw: 0, pitch: 0, mix: 1, spin: 0, wander: 1 }, 0);
  mark.innerHTML = renderSampleSVG(b.sample(2.18), {
    color: ink, size: 64, crop: 124, scale: 158, paper: surface, clay: true, uid: 'logo', background: null,
  });
}

export function setTheme(mode) {
  document.documentElement.dataset.theme = mode;
  store.set('blubbles.theme', mode);
  if (label) label.textContent = mode === 'dark' ? 'Light' : 'Dark';
  btn?.setAttribute('aria-label', mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  drawLogo();
  document.dispatchEvent(new CustomEvent('blubbles:theme', { detail: mode }));
}

btn?.addEventListener('click', () => {
  setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
});
setTheme(document.documentElement.dataset.theme || 'light');

// Route preloading where Speculation Rules are missing: fetch the page on intent.
if (!HTMLScriptElement.supports?.('speculationrules')) {
  const warmed = new Set();
  const warm = (e) => {
    const a = e.target.closest?.('a[href^="/"]');
    if (!a || warmed.has(a.pathname) || a.pathname === location.pathname) return;
    warmed.add(a.pathname);
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.href = a.pathname;
    document.head.append(link);
  };
  for (const type of ['pointerover', 'touchstart', 'focusin']) document.addEventListener(type, warm, { passive: true });
}
