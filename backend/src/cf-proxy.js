// cf-proxy.js — stateless passthrough to api.cloudflare.com for the VLESS flow,
// plus the OAuth 2.0 (PKCE) login so users sign in with the official
// «Войти через Cloudflare» consent screen instead of pasting a token.
//
// Privacy contract (this is the whole point of the design):
//   • The user's Cloudflare token lives ONLY in an HttpOnly cookie on their
//     browser. This server never stores it — no DB, no cache, no file, no
//     in-memory registry — and never logs it.
//   • The server is a dumb pipe: the browser orchestrates every Cloudflare
//     API call; this module only validates the target, attaches the token,
//     forwards the request, and returns the response. Nothing else.
//
// Security:
//   • Strict allowlist of CF endpoints we will forward — everything else 404s.
//   • The token is only read from the HttpOnly cookie (a custom `X-Warpgen`
//     header is required from our own frontend as CSRF armour).
//   • SameSite=Strict cookie: foreign origins never send it.
//   • OAuth: public client (PKCE S256, no client secret); the one-time
//     exchange of code→token happens here, then everything downstream is the
//     same dumb-pipe path as a pasted token. Access tokens are short-lived, so
//     the proxy refreshes them silently via the refresh token when CF says 401.

export const CF_TOKEN_COOKIE = 'cf_tok'; // HttpOnly — the raw token
export const CF_OK_COOKIE = 'cf_ok'; // JS-readable marker for the navbar indicator
export const CF_SCRIPT_COOKIE = 'cf_script'; // last deployed worker name (client-side reuse)
export const CF_ACCOUNT_COOKIE = 'cf_acc'; // last used account id
export const CF_REFRESH_COOKIE = 'cf_refresh'; // HttpOnly — OAuth refresh token

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
const PROXY_HEADER = 'x-warpgen';

const ROUTES = [
  ['GET', /^\/accounts$/],
  ['GET', /^\/accounts\/[0-9a-f]{32}$/],
  ['GET', /^\/memberships$/],
  ['GET', /^\/accounts\/[0-9a-f]{32}\/workers\/subdomain$/],
  // создать subdomain аккаунта — PUT (документировано; POST на этом пути не существует)
  ['PUT', /^\/accounts\/[0-9a-f]{32}\/workers\/subdomain$/],
  ['GET', /^\/accounts\/[0-9a-f]{32}\/workers\/scripts$/],
  ['PUT', /^\/accounts\/[0-9a-f]{32}\/workers\/scripts\/[a-z0-9_-]{1,100}$/],
  ['GET', /^\/accounts\/[0-9a-f]{32}\/workers\/scripts\/[a-z0-9_-]{1,100}$/],
  ['DELETE', /^\/accounts\/[0-9a-f]{32}\/workers\/scripts\/[a-z0-9_-]{1,100}$/],
];

function allowed(method, path) {
  return ROUTES.some(([m, re]) => m === method && re.test(path));
}

function safeJson(body) {
  if (body == null) return {};
  // /api/cf/oauth-exchange идёт через express.json -> body уже объект; /proxy
  // через express.raw -> body буфер. Принимаем оба, чтобы не путаться в типах.
  if (typeof body === 'object' && !Buffer.isBuffer(body)) return body;
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    return {};
  }
}

const COOKIE_MAX_AGE = 30 * 24 * 3600; // 30 days

const DEFAULT_OAUTH_AUTH_URL = 'https://dash.cloudflare.com/oauth2/auth';
const DEFAULT_OAUTH_TOKEN_URL = 'https://dash.cloudflare.com/oauth2/token';
const DEFAULT_OAUTH_USERINFO_URL = 'https://dash.cloudflare.com/oauth2/userinfo';

function pickAccountId(j) {
  if (!j || typeof j !== 'object') return '';
  const cands = [
    j.account_id, j.accountId,
    j.account && (j.account.id || j.account.account_id),
    Array.isArray(j.accounts) && (j.accounts[0]?.id || j.accounts[0]),
  ];
  for (const c of cands) {
    if (typeof c === 'string' && /^[0-9a-f]{32}$/.test(c)) return c;
  }
  return '';
}

function accountCookie(id) {
  return `${CF_ACCOUNT_COOKIE}=${id}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE}`;
}

// куки входа: токен + JS-маркер (+ refresh-токен для OAuth-входа)
function authCookies(token, refreshToken) {
  const cks = [
    `${CF_TOKEN_COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE}`,
    `${CF_OK_COOKIE}=1; Secure; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE}`,
  ];
  if (refreshToken) {
    cks.push(`${CF_REFRESH_COOKIE}=${refreshToken}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE}`);
  }
  return cks;
}

export function createCfProxy({ fetchImpl = fetch, oauth = null } = {}) {
  const oauthCfg = oauth || null;
  const authUrl = (oauthCfg && oauthCfg.authUrl) || DEFAULT_OAUTH_AUTH_URL;
  const tokenUrl = (oauthCfg && oauthCfg.tokenUrl) || DEFAULT_OAUTH_TOKEN_URL;
  const userinfoUrl = (oauthCfg && oauthCfg.userinfoUrl) || DEFAULT_OAUTH_USERINFO_URL;

  const cfFetch = async (method, path, { token, body, contentType } = {}) => {
    const headers = { Authorization: `Bearer ${token}` };
    if (body !== undefined) {
      headers['Content-Type'] = contentType;
    }
    const res = await fetchImpl(`${CF_API_BASE}${path}`, {
      method,
      headers,
      body,
      redirect: 'manual',
    });
    return res;
  };

  // stateless OAuth-обмен на dash.cloudflare.com/oauth2/token (PKCE, без секрета)
  const tokenExchange = async (params) => {
    const body = new URLSearchParams({ client_id: oauthCfg.clientId, ...params }).toString();
    const res = await fetchImpl(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      redirect: 'manual',
    });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };

  return {
    // --- POST /api/cf/logout
    async logout(req, res) {
      // CSRF-броня: наш фронтенд шлёт этот вызов с X-Warpgen. Куки SameSite=Strict
      // и так не уедут с чужого origin (вызов был бы пустышкой), но заголовок дешёв.
      if (req.headers[PROXY_HEADER] !== '1') {
        return res.status(403).json({ error: 'forbidden' });
      }
      res.setHeader('Set-Cookie', [
        `${CF_TOKEN_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`,
        `${CF_OK_COOKIE}=; Secure; SameSite=Strict; Path=/; Max-Age=0`,
        `${CF_SCRIPT_COOKIE}=; Secure; SameSite=Strict; Path=/; Max-Age=0`,
        `${CF_ACCOUNT_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`,
        `${CF_REFRESH_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`,
      ]);
      return res.json({ ok: true });
    },

    // --- GET /api/cf/status — does the client hold a stored token?
    status(req, res) {
      const tok = req.cookies?.[CF_TOKEN_COOKIE] || '';
      const acc = req.cookies?.[CF_ACCOUNT_COOKIE] || '';
      return res.json({ authed: !!tok, account: acc || null });
    },

    // --- GET /api/cf/oauth — public config of the registered OAuth client.
    // client_id of a public client is not a secret (it lives in the authorize URL
    // anyway); state + code_challenge are per-request and added by the browser.
    oauthConfig(_req, res) {
      if (!oauthCfg || !oauthCfg.clientId) return res.json({ client_id: null });
      const u = new URL(authUrl);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('client_id', oauthCfg.clientId);
      u.searchParams.set('redirect_uri', oauthCfg.redirectUri);
      u.searchParams.set('scope', (oauthCfg.scopes || []).join(' '));
      u.searchParams.set('code_challenge_method', 'S256');
      return res.json({ client_id: oauthCfg.clientId, auth_url: u.href });
    },

    // --- POST /api/cf/oauth-exchange — PKCE exchange: code → token.
    // The browser sends { code, code_verifier }; the server does one stateless
    // call to dash.cloudflare.com and stores access/refresh tokens in HttpOnly
    // cookies. Nothing is stored server-side.
    async oauthExchange(req, res) {
      if (!oauthCfg || !oauthCfg.clientId) return res.status(404).json({ error: 'не настроено' });
      const { code, code_verifier } = safeJson(req.body);
      if (!code || !code_verifier) return res.status(400).json({ error: 'нет кода или code_verifier' });
      try {
        const t = await tokenExchange({
          grant_type: 'authorization_code',
          code,
          redirect_uri: oauthCfg.redirectUri,
          code_verifier,
        });
        if (t.status >= 400 || !t.json.access_token) {
          return res.status(502).json({ error: 'cloudflare не принял код — попробуй войти ещё раз' });
        }
        const cookies = authCookies(t.json.access_token, t.json.refresh_token);
        // OAuth-токен часто не умеет GET /accounts (403). Account id с userinfo
        // кладём в HttpOnly-куку, чтобы деплой не зависел от этого вызова.
        try {
          const ui = await fetchImpl(userinfoUrl, {
            headers: { Authorization: `Bearer ${t.json.access_token}` },
            redirect: 'manual',
          });
          const acc = pickAccountId(await ui.json().catch(() => ({})));
          if (acc) cookies.push(accountCookie(acc));
        } catch { /* без аккаунта вход всё равно валиден */ }
        res.setHeader('Set-Cookie', cookies);
        return res.json({ ok: true });
      } catch {
        return res.status(502).json({ error: 'cloudflare не ответил, попробуй ещё раз' });
      }
    },

    // --- POST /api/cf/proxy — generic allowlisted passthrough.
    // CF path in ?path=..., HTTP method = the request's own method.
    async proxy(req, res) {
      // CSRF armour: our own frontend always sends this header; foreign origins
      // cannot set it without a CORS preflight that we never allow.
      if (req.headers[PROXY_HEADER] !== '1') {
        return res.status(403).json({ error: 'forbidden' });
      }
      const token = req.cookies?.[CF_TOKEN_COOKIE] || '';
      if (!token) {
        return res.status(401).json({ error: 'не вошёл в cloudflare' });
      }
      const path = (req.query.path || '').toString();
      if (!path.startsWith('/') || !allowed(req.method, path)) {
        return res.status(404).json({ error: 'не найдено' });
      }

      // script name rides along so the client can reuse it next deploy
      const script = (req.headers['x-cf-script'] || '').toString().trim();
      const account = (req.headers['x-cf-account'] || '').toString().trim();
      const extra = [];
      if (/^[a-z0-9_-]{1,100}$/.test(script)) {
        extra.push(`${CF_SCRIPT_COOKIE}=${script}; Secure; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE}`);
      }
      if (/^[0-9a-f]{32}$/.test(account)) {
        extra.push(`${CF_ACCOUNT_COOKIE}=${account}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE}`);
      }

      // express.raw кладёт в req.body пустой объект {} на GET/DELETE без тела —
      // слать его в fetch нельзя (TypeError). Реальный парс-тело только Buffer.
      const reqBody = Buffer.isBuffer(req.body) ? req.body : undefined;
      const contentType = req.headers['content-type'] || 'application/json';
      let upstream;
      try {
        upstream = await cfFetch(req.method, path, { token, body: reqBody, contentType });
      } catch {
        return res.status(502).json({ error: 'cloudflare не ответил, попробуй ещё раз' });
      }

      // OAuth-токены живут недолго (expires_in). Если CF ответил 401, а в куки
      // есть refresh-токен — молча обновляем его и повторяем запрос один раз.
      // Для вставленных вручную API-токенов (без cf_refresh) это не срабатывает,
      // и клиент получит обычный 401 «войди заново».
      const refreshedCookies = [];
      if (upstream.status === 401 && oauthCfg && oauthCfg.clientId && req.cookies?.[CF_REFRESH_COOKIE]) {
        try {
          const t = await tokenExchange({
            grant_type: 'refresh_token',
            refresh_token: req.cookies[CF_REFRESH_COOKIE],
          });
          if (t.status < 400 && t.json.access_token) {
            const newRefresh = t.json.refresh_token || req.cookies[CF_REFRESH_COOKIE];
            refreshedCookies.push(...authCookies(t.json.access_token, newRefresh));
            upstream = await cfFetch(req.method, path, {
              token: t.json.access_token, body: reqBody, contentType,
            });
          }
        } catch { /* остаётся исходный 401 */ }
      }

      const body = Buffer.from(await upstream.arrayBuffer());
      // map CF errors to short RU messages, forward everything else verbatim
      let status = upstream.status;
      let payload = body;
      if (status >= 400) {
        // Любую CF-ошибку мапим в короткое RU-сообщение — без проверки
        // content-type: не-JSON/HTML от CF не должен светиться наружу и ломать
        // res.json() на клиенте. Клиенту (и тестам) нужен status + message.
        let message = 'cloudflare ответил ошибкой';
        if (status === 401) message = 'токен недействителен — войди заново';
        else if (status === 403) message = 'не хватает прав — выйди и войди заново';
        else if (status === 429) message = 'cloudflare ограничивает запросы — подожди минуту';
        payload = Buffer.from(JSON.stringify({ error: message }));
        // keep HTTP status semantics so the client can branch on it
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      if (extra.length || refreshedCookies.length) {
        res.setHeader('Set-Cookie', (res.getHeader('Set-Cookie') || []).concat(extra, refreshedCookies));
      }
      return res.status(status).send(payload);
    },
  };
}

// tiny cookie parser so we don't pull in a dependency for two reads
export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) { try { out[k] = decodeURIComponent(v); } catch { out[k] = v; } }
  }
  return out;
}
