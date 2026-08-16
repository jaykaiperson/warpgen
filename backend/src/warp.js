// warp.js — WARP client registration over the internal v0a2158 API.
// TLS pinned to exactly TLSv1.2 (Cloudflare returns 403 error 1020 otherwise).
// Headers must match the official app. CORS is absent -> backend is mandatory.
// After POST /reg the account is warp_enabled:false; working generators
// immediately PATCH {warp_enabled:true}. config.client_id is 3 reserved bytes,
// not the registration UUID.

import https from 'node:https';
import { gunzipSync } from 'node:zlib';
import { randomDevice } from './device.js';
import { WARP_PUBLIC_KEY } from './config.js';

const REG_HOST = 'api.cloudflareclient.com';
const REG_PATH = '/v0a2158/reg';
const REG_HEADERS = {
  'CF-Client-Version': 'a-6.10-1913',
  'User-Agent': 'okhttp/4.9.3',
  'Content-Type': 'application/json',
  Accept: 'application/json',
};

export class WarpError extends Error {
  constructor(code, status, message, retryAfter) {
    super(message);
    this.name = 'WarpError';
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function request(method, path, { body, token } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { ...REG_HEADERS };
    if (token) headers.Authorization = `Bearer ${token}`;
    const payload = body == null ? '' : body;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    const req = https.request(
      {
        host: REG_HOST,
        path,
        method,
        headers,
        // Регистрация строго по IPv4: у api.cloudflareclient.com всегда есть
        // A-записи, а IPv6 у нас (домашняя RU-линия) глобального роута не имеет —
        // по умолчанию Node пробует 2a06:98c1:... и ловит 8s таймаут (WARP_NETWORK).
        family: 4,
        timeout: 8000,
        minVersion: 'TLSv1.2',
        maxVersion: 'TLSv1.2',
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const status = res.statusCode || 0;
          if (status >= 200 && status < 300) {
            resolve({ status, body: buf, headers: res.headers });
          } else {
            const retryAfter = Number(res.headers['retry-after'] || 0) || undefined;
            reject(
              status === 401
                ? new WarpError('WARP_401', status, 'Регистрация отклонена (ключ использован повторно)')
                : status === 429
                  ? new WarpError('WARP_429', status, 'Cloudflare временно ограничивает запросы', retryAfter)
                  : status === 403
                    ? new WarpError('WARP_403', status, 'Cloudflare отклонил запрос (проверка TLS)')
                    : new WarpError('WARP_HTTP', status, `Cloudflare ответил статусом ${status}`)
            );
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new WarpError('WARP_NETWORK', 0, 'Таймаут соединения с Cloudflare'));
    });
    req.on('error', (err) => {
      reject(
        err instanceof WarpError
          ? err
          : new WarpError('WARP_NETWORK', 0, `Сеть недоступна (${err.code || 'ошибка'})`)
      );
    });
    if (payload) req.write(payload);
    req.end();
  });
}

const isGzip = (buf) =>
  buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b;

/** Decode config.client_id (4-char base64) into 3 reserved bytes. */
export function reservedFromClientId(clientId) {
  if (typeof clientId !== 'string' || !clientId) return null;
  let buf;
  try {
    buf = Buffer.from(clientId, 'base64');
  } catch {
    return null;
  }
  if (buf.length !== 3) return null;
  return { b64: clientId, bytes: [buf[0], buf[1], buf[2]] };
}

/** Defensive parser: ungzip when signaled or by magic bytes; unwrap `result`. */
export function parseRegistration(buf) {
  let raw = buf;
  if (isGzip(raw)) {
    try {
      raw = gunzipSync(raw);
    } catch {
      throw new WarpError('WARP_BAD', 0, 'Ответ Cloudflare повреждён');
    }
  }
  let json;
  try {
    json = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new WarpError('WARP_BAD', 0, 'Ответ Cloudflare не распознан (возможно, изменился API)');
  }
  const data = json && typeof json.result === 'object' && json.result ? json.result : json;
  const iface = (data && data.config && data.config.interface) || {};
  const addresses = iface.addresses || {};
  const peer = (data && data.config && data.config.peers && data.config.peers[0]) || {};
  const endpoint = peer.endpoint || {};
  const reserved = reservedFromClientId(data && data.config && data.config.client_id);
  return {
    id: data && data.id,
    token: data && data.token,
    warpEnabled: Boolean(data && data.warp_enabled),
    reserved,
    addressV4: addresses.v4 || '172.16.0.2',
    addressV6: addresses.v6 || null,
    mtu: iface.mtu || 1280,
    peerPublicKey: peer.public_key || WARP_PUBLIC_KEY,
    endpointHost: endpoint.host,
    endpointPort: endpoint.port,
  };
}

/**
 * Register a fresh WARP identity and enable the data-plane.
 * @param {string} publicKey  raw base64 X25519 public key (fresh per attempt)
 */
export async function registerWarpClient(publicKey) {
  const body = JSON.stringify({ key: publicKey, ...randomDevice() });
  const { body: postBody } = await request('POST', REG_PATH, { body });
  const created = parseRegistration(postBody);
  if (!created.id || !created.token) {
    throw new WarpError('WARP_BAD', 0, 'Cloudflare не вернул id/token регистрации');
  }
  const { body: patchBody } = await request('PATCH', `${REG_PATH}/${created.id}`, {
    body: JSON.stringify({ warp_enabled: true }),
    token: created.token,
  });
  const reg = parseRegistration(patchBody);
  return {
    addressV4: reg.addressV4 || created.addressV4,
    addressV6: reg.addressV6 || created.addressV6,
    peerPublicKey: reg.peerPublicKey || created.peerPublicKey || WARP_PUBLIC_KEY,
    reserved: reg.reserved || created.reserved,
    warpEnabled: reg.warpEnabled,
  };
}
