/** Invoke a global UI handler registered on `window` by name. */
export function callWin(fn, ...args) {
  const f = typeof window !== 'undefined' ? window[fn] : null;
  if (typeof f === 'function') return f(...args);
  return undefined;
}
