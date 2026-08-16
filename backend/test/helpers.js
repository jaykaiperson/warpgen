// helpers.js — tiny .conf parser for invariant tests.
export function parseConf(text) {
  const sections = {};
  let current = null;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const m = t.match(/^\[(.+)\]$/);
    if (m) {
      current = m[1];
      sections[current] = {};
      continue;
    }
    const eq = t.indexOf('=');
    if (eq === -1 || !current) continue;
    sections[current][t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
  }
  return sections;
}
