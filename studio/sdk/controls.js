// Reusable controls: segments and a named + hex colour picker. This module knows
// nothing about blubs or the SDK page; callers pass options, values and patches.
import { isHex } from './store.js';

const displayValue = (spec, value) => (value == null ? '' : String(value));

function signature(specs) {
  return specs
    .map((spec) => [
      spec.id,
      spec.type,
      spec.legend,
      (spec.options ?? spec.named ?? []).map((option) => option.value).join(','),
      spec.allowAuto ? 'auto' : '',
      spec.min,
      spec.max,
      spec.step,
    ].join('~'))
    .join('|');
}

/**
 * Mount controls in `host`. Call `update(specs, state)` whenever the state or the
 * visible spec set changes. A spec is:
 *   { id, type: 'segments', legend, options: [{ value, label }], value(state), patch(value, state) }
 *   { id, type: 'color', legend, named: [{ value, label, hex }], allowAuto, value(state), patch(value, state) }
 *   { id, type: 'range', legend, min, max, step, value(state), patch(value, state), format? }
 *   { id, type: 'toggle', legend, label?, value(state), patch(value, state) }
 *   { id, type: 'action', legend, options: [{ value, label }], run(value, { call, getState }) }
 * Add `shown(state)` to hide a control for the current state.
 */
export function createControls(host, { getState, onChange, call }) {
  let currentSignature = null;
  let entries = [];

  function commit(spec, value) {
    onChange(spec.patch(value, getState()));
  }

  function buildSegments(spec) {
    const field = document.createElement('fieldset');
    field.className = 'ctl';
    field.dataset.control = spec.id;
    const legend = document.createElement('legend');
    legend.textContent = spec.legend;
    const group = document.createElement('div');
    group.className = 'seg';
    const buttons = spec.options.map((option) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn seg-btn';
      button.dataset.value = displayValue(spec, option.value);
      button.textContent = option.label;
      button.addEventListener('click', () => commit(spec, option.value));
      group.append(button);
      return button;
    });
    field.append(legend, group);
    return {
      el: field,
      sync(state) {
        const value = displayValue(spec, spec.value(state));
        for (const button of buttons) {
          button.setAttribute('aria-pressed', button.dataset.value === value ? 'true' : 'false');
        }
      },
    };
  }

  function buildColor(spec) {
    const field = document.createElement('fieldset');
    field.className = 'ctl';
    field.dataset.control = spec.id;
    const legend = document.createElement('legend');
    legend.textContent = spec.legend;

    const row = document.createElement('div');
    row.className = 'swatches';
    let auto = null;
    if (spec.allowAuto) {
      auto = document.createElement('button');
      auto.type = 'button';
      auto.className = 'btn auto-btn';
      auto.dataset.value = 'auto';
      auto.textContent = 'Auto';
      auto.addEventListener('click', () => commit(spec, null));
      row.append(auto);
    }
    const swatches = spec.named.map((option) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'swatch';
      button.dataset.value = option.value;
      button.title = option.label;
      button.setAttribute('aria-label', option.label);
      const dot = document.createElement('span');
      dot.className = 'swatch-dot';
      dot.setAttribute('aria-hidden', 'true');
      dot.style.background = option.hex;
      button.append(dot);
      button.addEventListener('click', () => commit(spec, option.value));
      row.append(button);
      return button;
    });

    const label = document.createElement('label');
    label.className = 'hex';
    const labelText = document.createElement('span');
    labelText.textContent = 'Hex';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'hex-input';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 7;
    input.placeholder = '#rrggbb';
    input.setAttribute('aria-label', `${spec.legend} hex value`);
    input.addEventListener('input', () => {
      const raw = input.value.trim();
      if (raw === '') {
        setError('');
        return;
      }
      if (isHex(raw)) {
        setError('');
        commit(spec, raw.toLowerCase());
        return;
      }
      // A partial hex is not wrong yet; wait until it stops looking like one.
      if (/^#[0-9a-f]{0,6}$/i.test(raw)) {
        setError('');
        return;
      }
      setError('Use # followed by 6 hex digits, like #3f7fbf.');
    });
    input.addEventListener('blur', () => {
      const raw = input.value.trim();
      if (raw !== '' && !isHex(raw)) setError('Use # followed by 6 hex digits, like #3f7fbf.');
    });
    label.append(labelText, input);

    const error = document.createElement('p');
    error.className = 'field-error';
    error.setAttribute('role', 'status');
    error.hidden = true;
    function setError(message) {
      error.textContent = message;
      error.hidden = message === '';
      input.setAttribute('aria-invalid', message === '' ? 'false' : 'true');
    }

    field.append(legend, row, label, error);

    let lastValue;
    return {
      el: field,
      sync(state) {
        const value = spec.value(state);
        const changed = value !== lastValue;
        const namedValue = spec.named.some((option) => option.value === value) ? value : null;
        for (const button of swatches) {
          button.setAttribute('aria-pressed', button.dataset.value === namedValue ? 'true' : 'false');
        }
        if (auto) auto.setAttribute('aria-pressed', value == null ? 'true' : 'false');

        // Do not overwrite a reader mid-edit, but do clear their message when a
        // different control (or a colour chip) changes the value underneath them.
        if (document.activeElement !== input || changed) {
          const option = spec.named.find((item) => item.value === value);
          const next = value == null ? '' : isHex(value) ? value : (option?.hex ?? String(value));
          if (document.activeElement !== input || input.value.toLowerCase() !== next.toLowerCase()) {
            input.value = next;
          }
          setError('');
        }
        lastValue = value;
      },
    };
  }

  function buildRange(spec) {
    const field = document.createElement('fieldset');
    field.className = 'ctl';
    field.dataset.control = spec.id;
    const legend = document.createElement('legend');
    legend.textContent = spec.legend;

    const row = document.createElement('div');
    row.className = 'range-row';
    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'range-input';
    input.min = String(spec.min ?? 0);
    input.max = String(spec.max ?? 1);
    input.step = String(spec.step ?? 0.01);
    input.setAttribute('aria-label', spec.legend);
    const value = document.createElement('output');
    value.className = 'range-val mono';
    input.addEventListener('input', () => commit(spec, Number(input.value)));
    row.append(input, value);
    field.append(legend, row);

    return {
      el: field,
      sync(state) {
        const current = Number(spec.value(state));
        value.textContent = spec.format ? spec.format(current) : String(current);
        if (document.activeElement !== input || input.value !== String(current)) {
          input.value = String(current);
        }
      },
    };
  }

  function buildToggle(spec) {
    const field = document.createElement('fieldset');
    field.className = 'ctl';
    field.dataset.control = spec.id;
    const legend = document.createElement('legend');
    legend.textContent = spec.legend;
    const group = document.createElement('div');
    group.className = 'seg';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn seg-btn';
    button.textContent = spec.label ?? spec.legend ?? 'On';
    button.addEventListener('click', () => commit(spec, !spec.value(getState())));
    group.append(button);
    field.append(legend, group);
    return {
      el: field,
      sync(state) {
        button.setAttribute('aria-pressed', spec.value(state) ? 'true' : 'false');
      },
    };
  }

  function buildAction(spec) {
    const field = document.createElement('fieldset');
    field.className = 'ctl';
    field.dataset.control = spec.id;
    const legend = document.createElement('legend');
    legend.textContent = spec.legend;
    const group = document.createElement('div');
    group.className = 'seg';
    for (const option of spec.options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn seg-btn';
      button.dataset.value = displayValue(spec, option.value);
      button.textContent = option.label;
      button.addEventListener('click', () => spec.run(option.value, { call, getState }));
      group.append(button);
    }
    field.append(legend, group);
    return { el: field, sync() {} };
  }

  function rebuild(nextSpecs) {
    const active = document.activeElement;
    let focus = null;
    if (host.contains(active)) {
      const control = active.closest('[data-control]');
      focus = {
        id: control?.dataset.control ?? null,
        value: active.dataset.value ?? null,
        input: active.matches?.('input') ?? false,
      };
    }

    host.replaceChildren();
    const builders = {
      segments: buildSegments,
      color: buildColor,
      range: buildRange,
      toggle: buildToggle,
      action: buildAction,
    };
    entries = nextSpecs.map((spec) => {
      const build = builders[spec.type];
      if (!build) throw new TypeError(`Unknown control type ${JSON.stringify(spec.type)}.`);
      return build(spec);
    });
    for (const entry of entries) host.append(entry.el);

    if (focus?.id) {
      let target = null;
      if (focus.input) target = host.querySelector(`[data-control="${focus.id}"] input`);
      else if (focus.value != null) target = host.querySelector(`[data-control="${focus.id}"] [data-value="${focus.value}"]`);
      target?.focus({ preventScroll: true });
    }
  }

  return {
    update(nextSpecs, state) {
      const visible = nextSpecs.filter((spec) => !spec.shown || spec.shown(state));
      const nextSignature = signature(visible);
      if (nextSignature !== currentSignature) {
        rebuild(visible);
        currentSignature = nextSignature;
      }
      for (const entry of entries) entry.sync(state);
    },
  };
}
