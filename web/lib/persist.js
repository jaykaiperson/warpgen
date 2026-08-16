const AWG_KEY = 'fortochka_awg';
const LEGACY_KEY = 'warpgen_awg';

export function loadAwg() {
  try {
    const raw = localStorage.getItem(AWG_KEY) || localStorage.getItem(LEGACY_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data.config !== 'string') return null;
    return data;
  } catch {
    return null;
  }
}

export function saveAwg(data) {
  try {
    const payload = JSON.stringify({
      config: data.config,
      clashConfig: data.clashConfig,
      vpn_uri: data.vpn_uri,
      endpoint: data.endpoint,
    });
    localStorage.setItem(AWG_KEY, payload);
    try { localStorage.removeItem(LEGACY_KEY); } catch { /* */ }
  } catch { /* quota / private mode */ }
}
