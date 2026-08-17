// config.js — build WARP configs with strict field order.
// AmneziaWG config: junk fields must come in the exact order
// Jc -> Jmin -> Jmax -> S1..S4 -> H1..H4, MTU must be present, and
// no `Reserved` line (amneziawg-android rejects unknown keys).
// S/H MUST be 0 and 1..4 for WARP (stock WireGuard) — never the mesh values.

export const WARP_PUBLIC_KEY = 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=';

export function splitEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint) return { host: '', port: 0 };
  if (endpoint.startsWith('[')) {
    const m = endpoint.match(/^\[([^\]]+)\]:(\d+)$/);
    return m ? { host: m[1], port: Number(m[2]) } : { host: endpoint, port: 0 };
  }
  const i = endpoint.lastIndexOf(':');
  if (i <= 0) return { host: endpoint, port: 0 };
  return { host: endpoint.slice(0, i), port: Number(endpoint.slice(i + 1)) };
}

/**
 * @param {object} o
 * @param {string} o.privateKey
 * @param {string} o.addressV4
 * @param {string|null} o.addressV6
 * @param {string[]} o.dns
 * @param {number} o.mtu
 * @param {{jc:number,jmin:number,jmax:number}|null} o.junk
 * @param {string} o.peerPublicKey
 * @param {string} o.endpoint
 * @param {number} o.keepalive
 * @param {string|null} o.i1   QUIC Initial hex (no 0x) for `I1 = <b 0x…>`
 */
export function buildAmneziaConf(o) {
  const lines = ['[Interface]'];
  lines.push(`PrivateKey = ${o.privateKey}`);
  lines.push(`Address = ${o.addressV4}/32${o.addressV6 ? `, ${o.addressV6}/128` : ''}`);
  lines.push(`DNS = ${o.dns.join(', ')}`);
  lines.push(`MTU = ${o.mtu}`);
  if (o.junk) {
    lines.push(`Jc = ${o.junk.jc}`);
    lines.push(`Jmin = ${o.junk.jmin}`);
    lines.push(`Jmax = ${o.junk.jmax}`);
    lines.push('S1 = 0');
    lines.push('S2 = 0');
    lines.push('S3 = 0');
    lines.push('S4 = 0');
    lines.push('H1 = 1');
    lines.push('H2 = 2');
    lines.push('H3 = 3');
    lines.push('H4 = 4');
    if (o.i1) lines.push(`I1 = <b 0x${o.i1}>`);
  }
  lines.push('');
  lines.push('[Peer]');
  lines.push(`PublicKey = ${o.peerPublicKey}`);
  lines.push('AllowedIPs = 0.0.0.0/0, ::/0');
  lines.push(`Endpoint = ${o.endpoint}`);
  lines.push(`PersistentKeepalive = ${o.keepalive}`);
  lines.push('');
  return lines.join('\n');
}

/**
 * AmneziaVPN JSON — единственный формат импорта, который несёт имя (description).
 * Зеркалит ровно то, что extractWireGuardConfig (amnezia-client) сам строит из
 * raw .conf импорта, но с description = WARP_NAME. Используется в глубокой
 * ссылке vpn:// («Открыть в AmneziaVPN»); QR остаётся на сыром .conf — тот
 * формат сканер импортит, а имя ставит автоматически («Server N»).
 */
export const WARP_NAME = 'форточка';

export function buildAmneziaJson(o, rawConfig) {
  const { host, port } = splitEndpoint(o.endpoint);
  const address = `${o.addressV4}/32${o.addressV6 ? `, ${o.addressV6}/128` : ''}`;
  const lastConfig = {
    config: rawConfig,
    hostName: host,
    port,
    client_priv_key: o.privateKey,
    client_ip: address,
    server_pub_key: o.peerPublicKey,
    mtu: String(o.mtu),
  };
  if (o.keepalive) lastConfig.persistent_keep_alive = String(o.keepalive);
  lastConfig.allowed_ips = ['0.0.0.0/0', '::/0'];
  if (o.junk) {
    lastConfig.Jc = String(o.junk.jc);
    lastConfig.Jmin = String(o.junk.jmin);
    lastConfig.Jmax = String(o.junk.jmax);
    lastConfig.S1 = '0';
    lastConfig.S2 = '0';
    lastConfig.S3 = '0';
    lastConfig.S4 = '0';
    lastConfig.H1 = '1';
    lastConfig.H2 = '2';
    lastConfig.H3 = '3';
    lastConfig.H4 = '4';
    if (o.i1) lastConfig.I1 = `<b 0x${o.i1}>`;
  }
  const container = {
    container: 'amnezia-awg',
    'amnezia-awg': {
      last_config: JSON.stringify(lastConfig),
      isThirdPartyConfig: true,
      port: String(port),
      transport_proto: 'udp',
    },
  };
  return JSON.stringify({
    containers: [container],
    defaultContainer: 'amnezia-awg',
    description: WARP_NAME,
    dns1: o.dns[0],
    dns2: o.dns[o.dns.length - 1],
    hostName: host,
  });
}
