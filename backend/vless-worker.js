// vless-worker.js — deployable Cloudflare Worker: VLESS + XHTTP (mode: stream-one).
// This is the SCRIPT the site deploys onto the USER's Cloudflare account via the API.
// It stays minimal and stable: one inbound, direct TCP egress. No panel, no
// subscription, no config endpoint — the user imports a plain vless:// link.
//
// Env vars (set as plain_text bindings at deploy time):
//   UUID  — the per-user vless UUID (required)
//   PATH  — the per-user random path the client POSTs to (optional; if empty,
//           any path is accepted)
//
// Egress note: Workers have TCP sockets only (no UDP), so this proxy is
// TCP-only. That is by design — VLESS over XHTTP is a web-traffic masquerade.

import { connect } from 'cloudflare:sockets';

// ---------------------------------------------------------------------------
// pure helpers (exported for unit tests)
// ---------------------------------------------------------------------------

const ADDRESS_TYPE_IPV4 = 1;
const ADDRESS_TYPE_URL = 2;
const ADDRESS_TYPE_IPV6 = 3;

export function parseUuidBytes(uuid) {
  const hex = uuid.replaceAll('-', '');
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return bytes;
}

// Путь, которым клиенты реально шлют POST: Xray GetNormalizedPath() безусловно
// добавляет завершающий '/' к path из ссылки (session placement = "path"). Поэтому
// воркер принимает и /p, и /p/; всё остальное — «мёртвый API» (404).
export function acceptsPath(pathname, path) {
  if (!path) return true;
  return pathname === path || pathname === path + '/';
}

function uuidEqual(a, b) {
  for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Parse a VLESS request header from a (possibly partial) byte buffer.
// Returns { ok: true, version, hostname, port, headerLen, data } once the whole
// header is present; { ok: false, need: n } if n more bytes are required; or
// { ok: false, error } on a malformed/invalid header.
export function parseVlessHeader(buf, uuid) {
  if (buf.length < 2) return { ok: false, need: 2 - buf.length };

  const version = buf[0];
  // id — 16 байт; если пришли не все (мелкий TCP-чанк), ждём остаток,
  // а не режем неполный id и не отвечаем «invalid UUID».
  if (buf.length < 17) return { ok: false, need: 17 - buf.length };
  const id = buf.subarray(1, 17);
  if (!uuidEqual(id, uuid)) return { ok: false, error: 'invalid UUID' };
  // байт длины аддонов (обычно 0) ещё может не прийти
  if (buf.length < 18) return { ok: false, need: 18 - buf.length };

  const pbLen = buf[17];
  const cmdOff = 18 + pbLen;
  if (buf.length < cmdOff + 1) return { ok: false, need: cmdOff + 1 - buf.length };

  const cmd = buf[cmdOff];
  if (cmd !== 1) return { ok: false, error: `unsupported command: ${cmd}` };

  const addrOff = cmdOff + 1;
  if (buf.length < addrOff + 3) return { ok: false, need: addrOff + 3 - buf.length };

  const port = (buf[addrOff] << 8) | buf[addrOff + 1];
  const atype = buf[addrOff + 2];

  let headerLen = -1;
  let hostname = '';
  if (atype === ADDRESS_TYPE_IPV4) {
    headerLen = addrOff + 3 + 4;
    if (buf.length < headerLen) return { ok: false, need: headerLen - buf.length };
    hostname = `${buf[addrOff + 3]}.${buf[addrOff + 4]}.${buf[addrOff + 5]}.${buf[addrOff + 6]}`;
  } else if (atype === ADDRESS_TYPE_IPV6) {
    headerLen = addrOff + 3 + 16;
    if (buf.length < headerLen) return { ok: false, need: headerLen - buf.length };
    const parts = [];
    for (let i = 0; i < 16; i += 2)
      parts.push(((buf[addrOff + 3 + i] << 8) | buf[addrOff + 4 + i]).toString(16));
    hostname = parts.join(':');
  } else if (atype === ADDRESS_TYPE_URL) {
    // байт длины имени ещё может не прийти
    if (buf.length < addrOff + 4) return { ok: false, need: addrOff + 4 - buf.length };
    const len = buf[addrOff + 3];
    headerLen = addrOff + 4 + len;
    if (buf.length < headerLen) return { ok: false, need: headerLen - buf.length };
    hostname = new TextDecoder().decode(buf.subarray(addrOff + 4, headerLen));
  } else {
    return { ok: false, error: `bad address type: ${atype}` };
  }

  if (!hostname) return { ok: false, error: 'empty hostname' };
  return { ok: true, version, hostname, port, headerLen, data: buf.subarray(headerLen) };
}

// ---------------------------------------------------------------------------
// request handling
// ---------------------------------------------------------------------------

const BUFFER_SIZE = 16 * 1024;

function closeSocket(socket) {
  try {
    socket.close();
  } catch { /* already closed */ }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const uuid = env.UUID || '';
    const path = env.PATH || '';

    // decoy: anything that is not a proxy POST looks like an empty API endpoint
    if (request.method !== 'POST') {
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    }
    if (!acceptsPath(url.pathname, path)) {
      return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    if (!uuid) return new Response('not configured', { status: 500 });

    const uuidBytes = parseUuidBytes(uuid);
    let reader;
    try {
      reader = request.body.getReader({ mode: 'byob' });
    } catch {
      return new Response('bad request', { status: 400 });
    }

    // 1) accumulate the request body until the VLESS header parses
    let acc = new Uint8Array(0);
    const chunk = new Uint8Array(BUFFER_SIZE);
    let parsed = null;
    try {
      for (;;) {
        const { value, done } = await reader.readAtLeast(1, chunk);
        if (value) {
          const next = new Uint8Array(acc.length + value.length);
          next.set(acc, 0);
          next.set(value, acc.length);
          acc = next;
        }
        parsed = parseVlessHeader(acc, uuidBytes);
        if (parsed.ok || parsed.error) break;
        if (done) break;
      }
    } catch {
      return new Response('bad request', { status: 400 });
    }

    if (!parsed || !parsed.ok) {
      await reader.cancel().catch(() => {});
      return new Response('bad request', { status: 400 });
    }

    // 2) connect to the proxied target (TCP only — Workers have no UDP)
    let target;
    try {
      target = connect({ hostname: parsed.hostname, port: parsed.port });
      await target.opened;
    } catch {
      await reader.cancel().catch(() => {});
      return new Response('upstream error', { status: 502 });
    }

    // 3) downstream: VLESS response header (version, 0) then the target stream
    const ts = new TransformStream({
      start(c) {
        c.enqueue(new Uint8Array([parsed.version, 0]));
      },
      transform(chunk, c) {
        c.enqueue(chunk);
      },
    });
    target.readable.pipeTo(ts.writable).catch(() => closeSocket(target));

    // Заголовки как в cfxhttp (проверенная в проде реализация stream-one):
    // маскировка под gRPC-трафик + запрет буферизации ответа на CDN.
    const response = new Response(ts.readable, {
      headers: {
        'X-Accel-Buffering': 'no',
        'Cache-Control': 'no-store',
        'Content-Type': 'application/grpc',
        'User-Agent': 'Go-http-client/2.0',
      },
    });

    // 4) upstream: leftover header data + rest of the request body -> target
    const pump = (async () => {
      const w = target.writable.getWriter();
      try {
        if (parsed.data.length) await w.write(parsed.data);
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          await w.write(value);
        }
        await w.close();
      } catch {
        try {
          await w.abort();
          await reader.cancel();
        } catch { /* ignore */ }
      }
    })();
    ctx.waitUntil(pump);

    return response;
  },
};
