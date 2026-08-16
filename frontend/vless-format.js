// vless-format.js — чистая клиентская генерация vless:// (VLESS + XHTTP).
// Никакого DOM и никакого сервера: UUID, путь, endpoint и обфускация рождаются
// в браузере, чтобы конфиги с сайта не несли общих сигнатур. ESM-модуль —
// его же гоняют node-тесты.
//
// Зачем тут «пул», а не один SNI: SNI в этом стеке всегда равен уникальному
// хосту самого воркера пользователя ({script}.{sub}.workers.dev) — иначе CF
// не отмаршрутизирует TLS. Общей сигнатурой стали бы одинаковые для всех
// конфигов IP/порт/path/fp, поэтому они рандомизируются из пулов ниже.

'use strict';

export const PROFILE_NAME = '⛅ WARP';

// Проверенные живые anycast-адреса Cloudflare (TLS-проба 2026-08-16).
// «Чистота» под конкретный оператора меняется — пул легко обновить.
export const CF_IP_POOL = [
  '104.16.1.1', '104.17.1.1', '104.18.1.1', '104.21.1.1',
  '104.26.1.1', '104.28.1.1', '104.29.1.1', '104.30.1.1',
  '104.31.1.1', '172.64.1.1', '172.65.1.1', '172.67.1.1',
  '172.68.1.1', '172.70.1.1', '104.16.64.1', '104.16.128.1',
  '104.16.200.1', '172.64.64.1', '188.114.101.1', '188.114.102.1',
];

// Порт подключения — поддерживаемые CF HTTPS-порты.
export const CF_PORTS = [443, 2053, 2096, 8443];

// uTLS-фингерпринты: рандомим, чтобы клиентский TLS не был одинаковым.
export const FINGERPRINTS = ['chrome', 'firefox', 'safari', 'edge', 'ios', 'random'];

const HEX = '0123456789abcdef';

export function randHex(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  let s = '';
  for (let i = 0; i < n; i++) s += HEX[b[i] & 15];
  return s;
}

export function genUuid() {
  return crypto.randomUUID();
}

// Случайный путь POST'а воркера. Не «/xhttp/»-как-у-всех: сегменты разной
// длины и алфавита, чтобы конфиги между собой не совпадали.
export function genPath() {
  const seg = () => {
    const len = 6 + Math.floor(Math.random() * 9); // 6..14
    const b = new Uint8Array(len);
    crypto.getRandomValues(b);
    const pool = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < len; i++) s += pool[b[i] % pool.length];
    return s;
  };
  const r = Math.random();
  const p = r < 0.4 ? `/media/${seg()}` : r < 0.7 ? `/api/v3/${seg()}` : `/${seg()}/${seg()}`;
  return p;
}

// Имя воркера на аккаунте пользователя. Без «warp»/«vless» в имени — просто
// случайный токен, чтобы имя не светило назначение в URL и логах.
export function genScriptName() {
  return `w${randHex(8)}`;
}

// workers.dev-сабдомен аккаунта (если у аккаунта его ещё нет).
export function genSubdomain() {
  return `a${randHex(10)}`;
}

export function pickIp() {
  return CF_IP_POOL[Math.floor(Math.random() * CF_IP_POOL.length)];
}

export function pickPort() {
  return CF_PORTS[Math.floor(Math.random() * CF_PORTS.length)];
}

export function pickFingerprint() {
  return FINGERPRINTS[Math.floor(Math.random() * FINGERPRINTS.length)];
}

// vless:// ссылка в формате, который понимают Happ, Hiddify, v2rayNG.
// Параметры xhttp — из парсера v2rayNG (FmtBase/VlessFmt): type=mode=path=host=,
// плюс общие security/sni/fp/alpn. mode=stream-one — единственный режим, который
// корректно обслуживает наш простой воркер (xmux в XHTTP клиентами отключается).
export function buildVlessLink({
  uuid,
  host,        // endpoint-хостовое имя воркера ({script}.{sub}.workers.dev)
  address,     // куда реально коннектиться: 优选IP или сам host
  port,
  path,
  fingerprint,
  name = PROFILE_NAME,
}) {
  const sni = host;
  const q = new URLSearchParams({
    encryption: 'none',
    security: 'tls',
    type: 'xhttp',
    mode: 'stream-one',
    path,
    host: sni,
    sni,
    fp: fingerprint || 'chrome',
    alpn: 'h2',
  });
  return `vless://${uuid}@${address}:${port}?${q.toString()}#${encodeURIComponent(name)}`;
}

// Обратный разбор — для round-trip тестов и показа «что внутри».
export function parseVlessLink(uri) {
  const m = /^vless:\/\/([^@]+)@([^:]+):(\d+)\?(.*)#(.*)$/.exec(uri);
  if (!m) return null;
  const q = new URLSearchParams(m[4]);
  return {
    uuid: m[1],
    address: m[2],
    port: Number(m[3]),
    path: q.get('path') || '',
    mode: q.get('mode') || '',
    type: q.get('type') || '',
    security: q.get('security') || '',
    sni: q.get('sni') || '',
    fp: q.get('fp') || '',
    alpn: q.get('alpn') || '',
    name: decodeURIComponent(m[5]),
  };
}
