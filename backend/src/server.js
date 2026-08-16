// server.js — Express: static frontend + POST /api/generate + /healthz.
// One process serves both the page and the API (no CORS, same origin).
// Request bodies are never logged (they contain WG private keys).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

import { generateWarpKeypair } from './crypto.js';
import { registerWarpClient, WarpError } from './warp.js';
import { withApiTunnel, BootstrapError } from './bootstrap.js';
import { resolveParams } from './randomize.js';
import { buildAmneziaConf, buildPlainConf, buildClashYaml, buildAmneziaJson } from './config.js';
import { generateI1Hex } from './cps.js';
import { qrDataUrl } from './qr.js';
import { buildVpnLink } from './vpnlink.js';
import { createRateLimit } from './ratelimit.js';
import { createCfProxy, parseCookies } from './cf-proxy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const FRONTEND_DIR = path.join(ROOT, 'frontend');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '127.0.0.1';
const VERSION = 'v0.1';
// Статика не кэшируется вообще. С max-age=1h браузер после деплоя день
// отдавал старый app.js: «переключатель установки не работает», «QR пропал»
// (старый контракт vs новый API). max-age=0 -> conditional GET (304 если
// без изменений) — свежесть без потери скорости.
const STATIC_MAXAGE = 0;

const app = express();
app.set('trust proxy', 'loopback'); // Caddy sits on 127.0.0.1

// security headers: никакого встраивания в фреймы; HSTS без includeSubDomains —
// на поддоменах могут быть другие сервисы (напр. MC-сервер) без TLS.
app.use((_req, res, next) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});

// --- honest date stamp (server time at startup; style-spec: "дата реальная") ---
const MONTHS_RU = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const dateStamp = () => {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS_RU[d.getMonth()]} ${d.getFullYear()}`;
};
const STAMP_DATE = dateStamp();
const indexHtml = fs
  .readFileSync(path.join(FRONTEND_DIR, 'index.html'), 'utf8')
  .replaceAll('{{DATE}}', STAMP_DATE)
  .replaceAll('{{VERSION}}', VERSION);

// --- rate limit: per-IP + global sliding window ---
const ratelimit = createRateLimit({
  perIp: Number(process.env.RATE_LIMIT_PER_IP || 10),
  global: Number(process.env.RATE_LIMIT_GLOBAL || 30),
});

// --- Cloudflare account flow (VLESS): a stateless passthrough. ---
// The user's token lives only in an HttpOnly cookie; this process stores nothing
// (see cf-proxy.js for the full privacy contract). Separate, looser limits so a
// single deploy burst (~6 CF calls) is not throttled like WARP registration.
// OAuth-клиент «Войти через Cloudflare» (public client, PKCE). client_id
// публичный — не секрет. Если CF_OAUTH_CLIENT_ID не задан, кнопка входа
// остаётся неактивной («Вход пока недоступен»).
const cf = createCfProxy({
  oauth: {
    clientId: process.env.CF_OAUTH_CLIENT_ID || '',
    redirectUri: process.env.CF_OAUTH_REDIRECT_URI || 'https://warpgen.jaykai.ch/oauth-callback',
    scopes: (process.env.CF_OAUTH_SCOPES || 'workers-scripts.write workers-scripts.read account-settings.read offline_access')
      .split(/\s+/).filter(Boolean),
  },
});
const cfLoginLimit = createRateLimit({ perIp: 8, global: 60, windowMs: 60_000 });
const cfProxyLimit = createRateLimit({ perIp: 80, global: 300, windowMs: 60_000 });

// --- FIFO queue, concurrency cap, per-task wait timeout ---
const CONCURRENCY = 2;
const TASK_TIMEOUT_MS = 10_000;
let active = 0;
const waiters = [];

function enqueue(task) {
  return new Promise((resolve, reject) => {
    const entry = { task, resolve, reject, timer: null };
    entry.timer = setTimeout(() => {
      const i = waiters.indexOf(entry);
      if (i !== -1) {
        waiters.splice(i, 1);
        reject(new ApiError(503, 'очередь переполнена, попробуй ещё раз'));
      }
    }, TASK_TIMEOUT_MS);
    waiters.push(entry);
    pump();
  });
}

function pump() {
  while (active < CONCURRENCY && waiters.length) {
    const entry = waiters.shift();
    clearTimeout(entry.timer);
    active++;
    Promise.resolve()
      .then(entry.task)
      .then(entry.resolve, entry.reject)
      .finally(() => {
        active--;
        pump();
      });
  }
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// --- core: mint a fresh WARP identity and build the config bundle ---
async function mintConfig({ preset, family, junk }) {
  const mint = async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const keypair = generateWarpKeypair();
      try {
        const reg = await registerWarpClient(keypair.publicKey);
        const params = resolveParams({ preset, family, junk });
      // reserved = config.client_id (3 bytes), не токен регистрации. WARP
      // роутит и zero-reserved (проверено), reserved оставляем только для
      // Clash — тот формат умеет его нести.
      const reserved = reg.reserved?.bytes || null;
      // I1 = рандомный QUIC Initial: обходит RU DPI (классифицирует поток
      // как QUIC -> data-plane IPv4+IPv6 проходит). Нужен ТОЛЬКО вместе с junk.
      const i1 = junk ? generateI1Hex() : null;
      const shared = {
        ...params,
        privateKey: keypair.privateKey,
        addressV4: reg.addressV4,
        addressV6: reg.addressV6,
        peerPublicKey: reg.peerPublicKey,
        reserved,
        i1,
      };
      const config = buildAmneziaConf(shared);
      const plainConfig = buildPlainConf(shared);
      const clashConfig = buildClashYaml(shared);
      // QR кодирует РАВНЫЙ конфиг-текст, не vpn://: сканер AmneziaVPN
      // отклоняет vpn:// в QR («недопустимый QR-код»), а сырой текст импортит.
      // (vpn:// остаётся как глубокая ссылка «открыть в AmneziaVPN»).
      // QR для каждого формата: amnezia (с junk/I1) / plain (без обфускации) / clash.
      // глубокая ссылка несёт Amnezia-JSON с именем «☁️ WARP» (extractConfigFromData
      // принимает base64(zlib(json)) и сохраняет description); QR остаётся на сыром
      // .conf — сканер требует именно его (base64(zlib(.conf)) он отвергает).
      const vpn_uri = buildVpnLink(buildAmneziaJson(shared, config));
      // config-конфиг впритык к лимиту QR (v40-L = 2953 байта): переполнение
      // (длинный addressV6/DNS/I1) не должно ронять генерацию в 500 — понятная
      // ошибка вместо этого. plain/clash в разы меньше лимита.
      const qr_data_uris = {
        config: await qrDataUrl(config).catch(() => {
          throw new ApiError(422, 'конфиг получился слишком большим для QR — попробуй ещё раз');
        }),
        plainConfig: await qrDataUrl(plainConfig),
        clashConfig: await qrDataUrl(clashConfig),
      };
      return {
        config,
        plainConfig,
        clashConfig,
        qr_data_uris,
        vpn_uri,
        preset,
        endpoint: params.endpoint,
        reserved,
      };
    } catch (err) {
      // 401 = key reuse — retry once with a fresh keypair.
      if (err.code === 'WARP_401' && attempt === 0) continue;
      throw err;
    }
  }
  throw new WarpError('WARP_401', 0, 'Регистрация отклонена');
  };

  try {
    return await mint();
  } catch (err) {
    // RU-линия SNI-режет TLS до api.cloudflareclient.com (WARP_NETWORK) —
    // регистрируемся через временный бутстрап-туннель (транспорт, не роут).
    if (err.code === 'WARP_NETWORK') {
      console.log('[warpgen] reg через бутстрап-туннель (прямой путь SNI-фильтрован)');
      return await withApiTunnel(mint);
    }
    throw err;
  }
}

const PRESETS = new Set(['auto', 'mobile', 'desktop', 'ipv6', 'classic']);

const RU_ERRORS = {
  WARP_401: 'регистрация не прошла, попробуй ещё раз',
  WARP_429: 'cloudflare ограничивает запросы — подожди минуту',
  WARP_403: 'cloudflare отклонил запрос, попробуй ещё раз',
  WARP_NETWORK: 'cloudflare не отвечает, попробуй через минуту',
  WARP_BAD: 'что-то поменялось в api cloudflare',
  WARP_HTTP: 'cloudflare ответил ошибкой, попробуй ещё раз',
};

function mapError(err) {
  if (err instanceof ApiError) return { status: err.status, message: err.message };
  if (err instanceof WarpError) {
    // CF рейт-лимитит нашу регистрацию (upstream) — это 429, а не 502
    const status = err.code === 'WARP_429' ? 429 : 502;
    return { status, message: RU_ERRORS[err.code] || 'не получилось, попробуй ещё раз' };
  }
  if (err instanceof BootstrapError) {
    return { status: 502, message: 'cloudflare не отвечает (даже через туннель), попробуй ещё раз' };
  }
  console.error('[warpgen] unexpected:', err && err.message ? err.message : err);
  return { status: 500, message: 'внутренняя ошибка сервера' };
}

// --- routes ----------------------------------------------------------------
// tiny cookie reader (we set 4 cookies for the CF flow; no cookie-parser dep)
app.use((req, _res, next) => {
  req.cookies = parseCookies(req.headers.cookie);
  next();
});

// Cloudflare account flow (VLESS). The proxy must come before the global JSON
// parser: it passes multipart deploy bodies through as raw bytes.
// rate limit ПЕРЕД парсингом тела: иначе неавторизованный флуд буферизовал бы
// до 256kb на запрос, не расходуя лимит. Guard (лимит) -> парсер -> handler.
const cfLimited = (limiter) => (req, res, next) => {
  const rl = limiter.check(req.ip || 'unknown');
  if (!rl.allowed) return res.status(429).json({ error: 'слишком много запросов — подожди минуту' });
  return next();
};
// все методы (GET/POST/PUT/DELETE) — клиент сам передаёт метод через request
app.all('/api/cf/proxy', cfLimited(cfProxyLimit), express.raw({ type: () => true, limit: '256kb' }), cf.proxy);
app.post('/api/cf/logout', cfLimited(cfLoginLimit), cf.logout);
app.get('/api/cf/status', cf.status);
app.get('/api/cf/oauth', cf.oauthConfig);
app.post('/api/cf/oauth-exchange', cfLimited(cfLoginLimit), express.json({ limit: '16kb' }), cf.oauthExchange);

// the deployable VLESS worker script — a static asset for the frontend
const vlessWorker = fs.readFileSync(path.join(__dirname, '..', 'vless-worker.js'), 'utf8');
app.get('/vless-worker.js', (_req, res) =>
  res.type('application/javascript').set('Cache-Control', 'no-store').send(vlessWorker));

app.use(express.json({ limit: '16kb' }));

app.use(express.static(FRONTEND_DIR, { index: false, maxAge: STATIC_MAXAGE }));
// CF redirect_uri is extensionless `/oauth-callback`. express.static will not
// map that to oauth-callback.html (no extensions:['html']).
const oauthCallbackHtml = fs.readFileSync(path.join(FRONTEND_DIR, 'oauth-callback.html'), 'utf8');
app.get('/oauth-callback', (_req, res) =>
  res.type('html').set('Cache-Control', 'no-store').send(oauthCallbackHtml));
app.get('/', (_req, res) => res.type('html').set('Cache-Control', 'no-store').send(indexHtml));

app.get('/healthz', (_req, res) => res.json({ ok: true }));

app.post('/api/generate', async (req, res) => {
  const ip = req.ip || 'unknown';
  const body = req.body || {};
  const preset = PRESETS.has(body.preset) ? body.preset : 'auto';
  const family = body.family === 'ipv6' ? 'ipv6' : 'ipv4';
  const junk = body.junk !== false;

  const rl = ratelimit.check(ip);
  if (!rl.allowed) {
    return res.status(429).json({ error: 'слишком много запросов — подожди минуту' });
  }

  try {
    const result = await enqueue(() => mintConfig({ preset, family, junk }));
    console.log(`[warpgen] ok ip=${ip} preset=${preset} family=${family} junk=${junk} endpoint=${result.endpoint}`);
    res.json(result);
  } catch (err) {
    const { status, message } = mapError(err);
    console.log(`[warpgen] err ip=${ip} preset=${preset} status=${status} msg=${message}`);
    res.status(status).json({ error: message });
  }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'не найдено' }));

// express.json parse/limit errors -> RU JSON, not HTML.
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    return res.status(400).json({ error: 'невалидный запрос' });
  }
  console.error('[warpgen] middleware:', err.message || err);
  res.status(500).json({ error: 'внутренняя ошибка сервера' });
});

app.listen(PORT, HOST, () => {
  console.log(`[warpgen] ${VERSION} · ${STAMP_DATE} · http://${HOST}:${PORT}`);
});
