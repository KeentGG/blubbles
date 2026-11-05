// One state store for the SDK page. Pure and DOM-free, so the page, the code
// generator and browser checks can use it outside the browser.
export const HEX = /^#[0-9a-f]{6}$/i;

export function isHex(value) {
  return typeof value === 'string' && HEX.test(value);
}

/** Structural equality for state values (strings, numbers, arrays, plain objects). */
export function same(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function createStore(initial = {}, resetTo = initial) {
  const base = JSON.parse(JSON.stringify(resetTo));
  let state = Object.freeze(JSON.parse(JSON.stringify(initial)));
  const listeners = new Set();
  const notify = (previous, meta = { reset: false }) => {
    for (const listener of listeners) listener(state, previous, meta);
    return state;
  };

  return {
    get() {
      return state;
    },
    set(patch) {
      const previous = state;
      state = Object.freeze({ ...state, ...patch });
      return notify(previous);
    },
    reset() {
      const previous = state;
      state = Object.freeze(JSON.parse(JSON.stringify(base)));
      return notify(previous, { reset: true });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
