// One colour control for anything that takes a colour: every palette in view, plus a
// custom hex. Mount it in any element; it knows nothing about what it is colouring.
const HEX = /^#[0-9a-f]{6}$/i;
let nextId = 0;

/**
 * @param root element to fill
 * @param options.label what is being coloured, for screen readers
 * @param options.palettes [{ id, label, colors: [names] }]
 * @param options.colors [{ id, label, hex }]
 * @param options.auto optional { label, title }: a "no colour of its own" choice
 * @param options.onPick called with { id, hex }; both null for auto
 */
export function createColorPicker(root, { label, palettes, colors, auto = null, onPick }) {
  const byId = new Map(colors.map((color) => [color.id, color]));
  const byHex = new Map(colors.map((color) => [color.hex, color]));
  const uid = `cp-${++nextId}`;

  root.classList.add('cp');
  root.innerHTML = `
    ${palettes.map((palette) => `
      <div class="cp-set">
        <span class="cp-set-name" id="${uid}-${palette.id}">${palette.label}</span>
        <div class="cp-dots" role="group" aria-labelledby="${uid}-${palette.id}">
          ${palette.colors.map((id) => {
            const color = byId.get(id);
            return `<button type="button" class="swatch" data-color="${id}" style="--c:${color.hex}" title="${color.label} ${color.hex}" aria-label="${label}: ${color.label}" aria-pressed="false" tabindex="-1"></button>`;
          }).join('')}
        </div>
      </div>`).join('')}
    <div class="cp-foot">
      <span class="cp-name"><span class="cp-chip" aria-hidden="true"></span><span class="cp-label"></span></span>
      <span class="cp-custom">
        ${auto ? `<button type="button" class="btn cp-auto" data-tone="auto" title="${auto.title}" aria-pressed="false">${auto.label}</button>` : ''}
        <label for="${uid}-hex">Hex</label>
        <input id="${uid}-hex" class="cp-hex" type="text" spellcheck="false" maxlength="7" aria-label="${label}: custom hex colour" />
        <button type="button" class="btn cp-pick" aria-label="${label}: pick a custom colour">Pick</button>
        <input type="color" class="native-color" tabindex="-1" aria-hidden="true" />
      </span>
    </div>`;

  const dots = [...root.querySelectorAll('.swatch')];
  const chip = root.querySelector('.cp-chip');
  const text = root.querySelector('.cp-label');
  const hexInput = root.querySelector('.cp-hex');
  const native = root.querySelector('.native-color');
  const autoButton = root.querySelector('.cp-auto');
  let currentHex = null;

  const emit = (id, hex) => onPick({ id, hex });
  const pickHex = (hex) => {
    const value = hex.toLowerCase();
    emit(byHex.get(value)?.id ?? null, value);
  };

  root.addEventListener('click', (event) => {
    const dot = event.target.closest('.swatch');
    if (dot) emit(dot.dataset.color, byId.get(dot.dataset.color).hex);
    else if (event.target.closest('.cp-auto')) emit(null, null);
    else if (event.target.closest('.cp-pick')) {
      if (typeof native.showPicker === 'function') {
        try { native.showPicker(); } catch { native.click(); }
      } else native.click();
    }
  });

  // One tab stop for all the swatches; arrows move between them.
  root.addEventListener('keydown', (event) => {
    const index = dots.indexOf(event.target);
    if (index < 0) return;
    const row = event.target.parentElement;
    const perRow = Math.round(row.clientWidth / (event.target.offsetWidth + parseFloat(getComputedStyle(row).columnGap || 0)));
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: perRow, ArrowUp: -perRow }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = dots[Math.min(dots.length - 1, Math.max(0, index + step))];
    dots.forEach((dot) => { dot.tabIndex = dot === next ? 0 : -1; });
    next.focus();
  });

  native.addEventListener('input', () => pickHex(native.value));
  hexInput.addEventListener('input', () => {
    let value = hexInput.value.trim();
    if (!value.startsWith('#')) value = `#${value}`;
    if (HEX.test(value)) pickHex(value);
  });
  hexInput.addEventListener('blur', () => {
    if (!HEX.test(hexInput.value)) hexInput.value = currentHex?.toUpperCase() ?? '';
  });
  hexInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') hexInput.blur();
  });

  return {
    /**
     * Show the current colour: a colour id, a hex, or null for auto. `name` marks a
     * colour derived from a named one, such as a seed's tinted pick.
     */
    set(value, name = null) {
      const hex = value === null ? null : byId.get(value)?.hex ?? value.toLowerCase();
      const color = byId.get(name) ?? byId.get(value) ?? byHex.get(hex) ?? null;
      currentHex = hex;
      dots.forEach((dot) => {
        const on = dot.dataset.color === color?.id;
        dot.classList.toggle('is-on', on);
        dot.setAttribute('aria-pressed', String(on));
      });
      if (!root.contains(document.activeElement)) {
        const stop = dots.find((dot) => dot.dataset.color === color?.id) ?? dots[0];
        dots.forEach((dot) => { dot.tabIndex = dot === stop ? 0 : -1; });
      }
      autoButton?.classList.toggle('is-on', value === null);
      autoButton?.setAttribute('aria-pressed', String(value === null));
      this.label = value === null ? auto?.label ?? '' : color?.label ?? 'Custom';
      this.hex = hex;
      chip.classList.toggle('is-auto', value === null);
      chip.style.background = hex ?? '';
      text.textContent = this.label;
      if (document.activeElement !== hexInput) hexInput.value = hex?.toUpperCase() ?? '';
      if (hex) native.value = hex;
    },
  };
}
