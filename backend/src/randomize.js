// randomize.js — anti-signature randomness for WARP -> AmneziaWG configs.
// Goal (owner): no single value shared across all generated configs ("без дыр").
// All endpoint pools live here — one place to update when ranges drift.

import { randInt, pick, shuffle, weightedPick } from './rng.js';

// --- Endpoint pools -------------------------------------------------------
// RU-reachable WARP ingress, raw IPs only (hostname blocked since mid-2025).
// IPv6 endpoints are the ::a29f: (162.159) mapping of the same v4 ranges.
const IPV4_POOL = [];
for (let d = 1; d <= 19; d++) IPV4_POOL.push(`162.159.192.${d}`);
for (let d = 1; d <= 10; d++) IPV4_POOL.push(`162.159.195.${d}`);
IPV4_POOL.push('188.114.96.1', '188.114.97.1', '188.114.98.1', '188.114.99.1');

// v6-эндпоинтов нет: 2606:4700:d0::a29f:* (маппинг тех же v4) с RU-линии не
// поднимают handshake (нет нативного v6 до эндпоинта / DPI). v6 data-plane
// идёт ВНУТРИ туннеля и с v4-эндпоинтом (E2E: PING-V6 PASS), поэтому кнопка
// «IPv6» в фронтенде должна давать тот же рабочий v4-путь, а не битый.

// Endpoint ports. 2408 = main, 4500 = NAT-T fallback (forces keepalive 15),
// 500 / 1701 / 443 = rarer WARP fallbacks (443 makes the style-spec microcopy true).
const PORTS = [
  { port: 2408, w: 70 },
  { port: 4500, w: 20 },
  { port: 500, w: 4 },
  { port: 1701, w: 3 },
  { port: 443, w: 3 },
];

const MTUS = [1280, 1300, 1350, 1384, 1400, 1420];

// Public DNS resolvers; count and order are randomized per config.
const DNS_POOL = [
  '1.1.1.1', '1.0.0.1',
  '8.8.8.8', '8.8.4.4',
  '9.9.9.9', '149.112.112.112',
  '208.67.222.222', '208.67.220.220',
  '77.88.8.8', '77.88.8.1',
  '94.140.14.14', '94.140.15.15',
  '76.76.2.0', '76.76.10.0',
  '185.228.168.9', '185.228.169.9',
  '64.6.64.6', '64.6.65.6',
];

export const formatEndpoint = (ip, port) =>
  ip.includes(':') ? `[${ip}]:${port}` : `${ip}:${port}`;

function pickPort() {
  const { port } = weightedPick(PORTS);
  return { port, keepalive: port === 4500 ? 15 : randInt(15, 30) };
}

function randomDns() {
  // Один резолвер на конфиг. Причина: QR впритык к v40-L (2953 байта),
  // а полный form-addressV6 от CF + junk-блок съедают почти всё — 4 DNS
  // уводят worst-case за лимит (422 -> QR не отображается). DNS настраивается
  // на клиенте и не является сигнатурой на проводе, так что один резолвер
  // безопасен (вариативность — какой именно из пула).
  return [pick(DNS_POOL)];
}

/**
 * Resolve per-config randomness.
 * @param {object} o
 * @param {string} o.preset   auto|mobile|desktop|ipv6|classic
 * @param {string} o.family   ipv4|ipv6 (resolved by the frontend / detection)
 * @param {boolean} o.junk    checkbox state; false == Classic WARP (no J lines)
 * @returns {{
 *   mtu:number, dns:string[], endpoint:string, keepalive:number,
 *   junk:{ jc:number, jmin:number, jmax:number }|null,
 *   family:string
 * }}
 */
export function resolveParams({ preset = 'auto', family = 'ipv4', junk = true } = {}) {
  const effectiveFamily = preset === 'ipv6' || family === 'ipv6' ? 'ipv6' : 'ipv4';
  const effectiveJunk = junk && preset !== 'classic';

  const pool = IPV4_POOL; // всегда v4: v6-эндпоинты с RU не поднимают handshake
  const { port, keepalive } = pickPort();
  const endpoint = formatEndpoint(pick(pool), port);

  let junkParams = null;
  if (effectiveJunk) {
    const jmin = randInt(40, 160);
    junkParams = {
      // Jc < 4 -> handshake FAIL на RU-линии (E2E 2026-08-16: Jc=2 -> FAIL
      // с фикс I1-блобом, Jc=3..12 -> PASS). Держим запас от DPI.
      jc: randInt(4, 12),
      jmin,
      // Jmax must stay below MTU; 512 < min MTU (1280), so [jmin+1, 512] is always safe.
      jmax: randInt(jmin + 1, 512),
    };
  }

  return {
    mtu: pick(MTUS),
    dns: randomDns(),
    endpoint,
    keepalive,
    family: effectiveFamily,
    junk: junkParams,
  };
}
