// ratelimit.js — in-memory sliding window, per-IP + global cap.
// Bounds how many WARP identities we mint (CF reg API is rate-limited).
// Stale per-IP buckets are swept once per window so the map can't grow forever
// under a flood of unique IPs.

export function createRateLimit({ perIp = 10, global = 30, windowMs = 60_000 } = {}) {
  const ipBuckets = new Map(); // ip -> [timestamps]
  let globalWindow = [];       // [timestamps]
  let lastSweep = Date.now();

  const sweep = () => {
    const now = Date.now();
    for (const [ip, arr] of ipBuckets) {
      const fresh = arr.filter((t) => now - t < windowMs);
      if (fresh.length) ipBuckets.set(ip, fresh);
      else ipBuckets.delete(ip);
    }
  };

  /** @returns {{ allowed: boolean, reason: 'ip'|'global'|null }} */
  const check = (ip) => {
    const now = Date.now();
    if (now - lastSweep > windowMs) { sweep(); lastSweep = now; }

    globalWindow = globalWindow.filter((t) => now - t < windowMs);
    if (globalWindow.length >= global) return { allowed: false, reason: 'global' };

    const arr = ipBuckets.get(ip) || [];
    const fresh = arr.filter((t) => now - t < windowMs);
    if (fresh.length >= perIp) {
      ipBuckets.set(ip, fresh);
      return { allowed: false, reason: 'ip' };
    }
    fresh.push(now);
    ipBuckets.set(ip, fresh);
    globalWindow.push(now);
    return { allowed: true };
  };

  return { check };
}
