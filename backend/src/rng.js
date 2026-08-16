// rng.js — tiny randomness helpers for anti-signature parameters.
// Math.random is fine here: these are wire-neutral obfuscation values,
// not security keys (those come from crypto.js / X25519).

export const randInt = (min, max) =>
  Math.floor(Math.random() * (max - min + 1)) + min;

export const pick = (arr) => arr[randInt(0, arr.length - 1)];

export const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** Weighted pick: items = [{..., w: weight}] */
export const weightedPick = (items) => {
  const total = items.reduce((s, x) => s + x.w, 0);
  let r = Math.random() * total;
  for (const x of items) {
    r -= x.w;
    if (r < 0) return x;
  }
  return items[items.length - 1];
};
