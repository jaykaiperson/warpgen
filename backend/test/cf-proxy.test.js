// cf-proxy.test.js — stateless passthrough к Cloudflare API: allowlist, куки,
// статусы, маппинг ошибок. Весь CF-доступ замокан через injected fetchImpl.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCfProxy, parseCookies } from '../src/cf-proxy.js';

const TOKEN = 'cfat_abcdefghijklmnopqrstuvwxyz0123456789abcdefghij';
const ACCOUNT = '0123456789abcdef0123456789abcdef';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// записываем, какие запросы ушли в «Cloudflare»
function recordingFetch(calls, responder) {
  return async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers, body: init.body });
    return responder ? responder(calls[calls.length - 1]) : jsonResponse({ success: true, result: [] });
  };
}

function fakeRes() {
  const out = { statusCode: 200, headers: {}, body: undefined };
  const res = {
    status(c) { out.statusCode = c; return res; },
    json(o) { out.body = o; return res; },
    send(b) { out.body = b; return res; },
    setHeader(k, v) { out.headers[k] = v; return res; },
    getHeader(k) { return out.headers[k]; },
    _out: out,
  };
  return res;
}

const cookie = (res) => res._out.headers['Set-Cookie'] || [];

test('proxy: без X-Warpgen -> 403 (CSRF)', async () => {
  const cf = createCfProxy({ fetchImpl: () => jsonResponse({}) });
  const res = fakeRes();
  const req = { method: 'GET', query: { path: '/accounts' }, headers: {}, cookies: { cf_tok: TOKEN }, body: undefined };
  await cf.proxy(req, res);
  assert.equal(res._out.statusCode, 403);
});

test('proxy: нет токена в куки -> 401', async () => {
  const cf = createCfProxy({ fetchImpl: () => jsonResponse({}) });
  const res = fakeRes();
  const req = { method: 'GET', query: { path: '/accounts' }, headers: { 'x-warpgen': '1' }, cookies: {}, body: undefined };
  await cf.proxy(req, res);
  assert.equal(res._out.statusCode, 401);
});

test('proxy: путь вне allowlist -> 404', async () => {
  const cf = createCfProxy({ fetchImpl: () => jsonResponse({}) });
  const res = fakeRes();
  const req = { method: 'GET', query: { path: '/user/tokens/delete' }, headers: { 'x-warpgen': '1' }, cookies: { cf_tok: TOKEN }, body: undefined };
  await cf.proxy(req, res);
  assert.equal(res._out.statusCode, 404);
});

test('proxy: правильный GET пробрасывается с Bearer и возвращает JSON CF', async () => {
  const calls = [];
  const cf = createCfProxy({
    fetchImpl: recordingFetch(calls, () => jsonResponse({ success: true, result: [{ id: ACCOUNT, name: 'Me' }] })),
  });
  const res = fakeRes();
  const req = { method: 'GET', query: { path: '/accounts' }, headers: { 'x-warpgen': '1' }, cookies: { cf_tok: TOKEN }, body: undefined };
  await cf.proxy(req, res);
  assert.equal(res._out.statusCode, 200);
  // res.send(Buffer) — реальный контракт; клиент разбирает через res.json()
  assert.deepEqual(JSON.parse(res._out.body.toString('utf8')),
    { success: true, result: [{ id: ACCOUNT, name: 'Me' }] });
  const call = calls[0];
  assert.equal(call.url, 'https://api.cloudflare.com/client/v4/accounts');
  assert.equal(call.method, 'GET');
  assert.equal(call.headers.Authorization, `Bearer ${TOKEN}`);
});

test('proxy: GET с req.body={} (express.raw пустой) — не ломается и шлёт без тела', async () => {
  const calls = [];
  const cf = createCfProxy({
    fetchImpl: recordingFetch(calls, () => jsonResponse({ success: true, result: [] })),
  });
  const res = fakeRes();
  const req = {
    method: 'GET', query: { path: '/accounts' },
    headers: { 'x-warpgen': '1' }, cookies: { cf_tok: TOKEN },
    body: {}, // как express.raw оставляет на GET/DELETE без тела
  };
  await cf.proxy(req, res);
  assert.equal(res._out.statusCode, 200);
  const call = calls[0];
  assert.equal(call.body, undefined, 'пустой {} не должен уходить в fetch как body');
  assert.equal(call.headers['Content-Type'], undefined);
});

test('proxy: 429 мапится в RU-сообщение без тела CF', async () => {
  const cf = createCfProxy({ fetchImpl: () => jsonResponse({ errors: [{ code: 1000, message: 'ratelimit' }] }, 429) });
  const res = fakeRes();
  const req = { method: 'GET', query: { path: '/accounts' }, headers: { 'x-warpgen': '1' }, cookies: { cf_tok: TOKEN }, body: undefined };
  await cf.proxy(req, res);
  assert.equal(res._out.statusCode, 429);
  const body = res._out.body.toString('utf8');
  assert.ok(body.includes('ограничивает'), body);
  assert.ok(!body.includes('ratelimit'), 'тело CF наружу не светится');
});

test('proxy: ошибка CF с не-JSON телом (HTML/500) тоже мапится в RU JSON', async () => {
  const cf = createCfProxy({
    fetchImpl: () => new Response('<html>oops</html>', { status: 500, headers: { 'content-type': 'text/html' } }),
  });
  const res = fakeRes();
  const req = { method: 'GET', query: { path: '/accounts' }, headers: { 'x-warpgen': '1' }, cookies: { cf_tok: TOKEN }, body: undefined };
  await cf.proxy(req, res);
  assert.equal(res._out.statusCode, 500);
  const body = res._out.body.toString('utf8');
  assert.ok(body.includes('cloudflare ответил ошибкой'), body);
  assert.ok(!body.includes('oops'), 'сырое HTML CF наружу не уходит');
});

test('proxy: X-Cf-Script сохраняется в куки cf_script', async () => {
  const cf = createCfProxy({ fetchImpl: () => jsonResponse({ success: true, result: {} }) });
  const res = fakeRes();
  const req = {
    method: 'PUT', query: { path: `/accounts/${ACCOUNT}/workers/scripts/w12345678` },
    headers: { 'x-warpgen': '1', 'x-cf-script': 'w12345678' }, cookies: { cf_tok: TOKEN }, body: undefined,
  };
  await cf.proxy(req, res);
  const ck = cookie(res);
  assert.ok(ck.some((c) => c.startsWith('cf_script=w12345678')), ck.join(' | '));
});

test('proxy: X-Cf-Account сохраняется в куки cf_acc', async () => {
  const cf = createCfProxy({ fetchImpl: () => jsonResponse({ success: true, result: {} }) });
  const res = fakeRes();
  const req = {
    method: 'GET', query: { path: `/accounts/${ACCOUNT}/workers/subdomain` },
    headers: { 'x-warpgen': '1', 'x-cf-account': ACCOUNT }, cookies: { cf_tok: TOKEN }, body: undefined,
  };
  await cf.proxy(req, res);
  assert.ok(cookie(res).some((c) => c.startsWith(`cf_acc=${ACCOUNT}`)));
});

test('status: отражает наличие токена и сохранённый аккаунт', () => {
  const cf = createCfProxy();
  const res = fakeRes();
  cf.status({ cookies: { cf_tok: TOKEN, cf_acc: ACCOUNT } }, res);
  assert.deepEqual(res._out.body, { authed: true, account: ACCOUNT });
  const res2 = fakeRes();
  cf.status({ cookies: {} }, res2);
  assert.deepEqual(res2._out.body, { authed: false, account: null });
});

test('logout: чистит все 5 куки (включая cf_refresh, cf_acc HttpOnly)', () => {
  const cf = createCfProxy();
  const res = fakeRes();
  cf.logout({ headers: { 'x-warpgen': '1' } }, res);
  const ck = cookie(res);
  assert.equal(ck.length, 5);
  assert.ok(ck.every((c) => c.includes('Max-Age=0')));
  const acc = ck.find((c) => c.startsWith('cf_acc='));
  assert.ok(acc && acc.includes('HttpOnly'), 'cf_acc должен чиститься как HttpOnly');
});

test('logout: без X-Warpgen -> 403 (CSRF)', () => {
  const cf = createCfProxy();
  const res = fakeRes();
  cf.logout({ headers: {} }, res);
  assert.equal(res._out.statusCode, 403);
});

test('parseCookies: кривая кука (невалидный %zz) не валит разбор', () => {
  const parsed = parseCookies('a=%zz; b=ok');
  assert.equal(parsed.b, 'ok');
});

// --- OAuth (PKCE) ---

test('oauthConfig: без клиента -> {client_id: null}', () => {
  const cf = createCfProxy();
  const res = fakeRes();
  cf.oauthConfig({}, res);
  assert.deepEqual(res._out.body, { client_id: null });
});

test('oauthConfig: auth_url содержит все OAuth-параметры', () => {
  const cf = createCfProxy({
    oauth: {
      clientId: 'c123',
      redirectUri: 'https://warpgen.jaykai.ch/oauth-callback',
      scopes: ['workers-scripts.edit', 'account-settings.read'],
    },
  });
  const res = fakeRes();
  cf.oauthConfig({}, res);
  assert.equal(res._out.body.client_id, 'c123');
  const u = new URL(res._out.body.auth_url);
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('client_id'), 'c123');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://warpgen.jaykai.ch/oauth-callback');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('scope'), 'workers-scripts.edit account-settings.read');
});

test('oauthExchange: успешный PKCE-обмен -> куки + верный запрос к token endpoint', async () => {
  const calls = [];
  const cf = createCfProxy({
    oauth: { clientId: 'abc', redirectUri: 'https://warpgen.jaykai.ch/oauth-callback', scopes: ['workers-scripts.edit'] },
    fetchImpl: recordingFetch(calls, (call) => {
      if (call.url.includes('oauth2/token')) {
        return jsonResponse({ access_token: 'at123', refresh_token: 'rt456', expires_in: 3600 });
      }
      return jsonResponse({});
    }),
  });
  const res = fakeRes();
  await cf.oauthExchange({ body: { code: 'c1', code_verifier: 'v1' } }, res);
  assert.equal(res._out.statusCode, 200);
  const ck = cookie(res);
  assert.ok(ck.length >= 3);
  assert.ok(ck[0].startsWith('cf_tok=at123'));
  assert.ok(ck[0].includes('HttpOnly'));
  assert.ok(ck.some((c) => c.startsWith('cf_refresh=rt456')));
  const call = calls[0];
  assert.equal(call.url, 'https://dash.cloudflare.com/oauth2/token');
  assert.equal(call.method, 'POST');
  assert.ok(call.body.includes('grant_type=authorization_code'));
  assert.ok(call.body.includes('client_id=abc'));
  assert.ok(call.body.includes('code_verifier=v1'));
  assert.ok(call.body.includes('redirect_uri=https%3A%2F%2Fwarpgen.jaykai.ch%2Foauth-callback'));
});

test('oauthExchange: токен-эндпоинт вернул ошибку -> 502 без куки', async () => {
  const cf = createCfProxy({
    oauth: { clientId: 'abc' },
    fetchImpl: () => jsonResponse({ error: 'invalid_grant' }, 400),
  });
  const res = fakeRes();
  await cf.oauthExchange({ body: { code: 'c', code_verifier: 'v' } }, res);
  assert.equal(res._out.statusCode, 502);
  assert.equal(cookie(res).length, 0);
});

test('oauthExchange: без кода или verifier -> 400', async () => {
  const cf = createCfProxy({ oauth: { clientId: 'c' } });
  const res = fakeRes();
  await cf.oauthExchange({ body: { code_verifier: 'v' } }, res);
  assert.equal(res._out.statusCode, 400);
});

test('oauthExchange: OAuth не настроен -> 404', async () => {
  const cf = createCfProxy();
  const res = fakeRes();
  await cf.oauthExchange({ body: { code: 'c', code_verifier: 'v' } }, res);
  assert.equal(res._out.statusCode, 404);
});

test('proxy: 401 + refresh-токен в куки -> обновляет токен и повторяет один раз', async () => {
  const calls = [];
  let firstApi = true;
  const cf = createCfProxy({
    oauth: { clientId: 'abc' },
    fetchImpl: recordingFetch(calls, (call) => {
      if (call.url.includes('oauth2/token')) {
        return jsonResponse({ access_token: 'at_new', refresh_token: 'rt_new', expires_in: 3600 });
      }
      if (firstApi) { firstApi = false; return jsonResponse({ success: false }, 401); }
      return jsonResponse({ success: true, result: [{ id: ACCOUNT }] });
    }),
  });
  const res = fakeRes();
  const req = {
    method: 'GET', query: { path: '/accounts' },
    headers: { 'x-warpgen': '1' }, cookies: { cf_tok: 'at_old', cf_refresh: 'rt_old' }, body: undefined,
  };
  await cf.proxy(req, res);
  assert.equal(res._out.statusCode, 200);
  const ck = cookie(res);
  assert.ok(ck.some((c) => c.startsWith('cf_tok=at_new')), ck.join('|'));
  assert.ok(ck.some((c) => c.startsWith('cf_refresh=rt_new')), ck.join('|'));
  const apiCalls = calls.filter((c) => c.url.includes('client/v4/'));
  assert.equal(apiCalls.length, 2);
  assert.equal(apiCalls[1].headers.Authorization, 'Bearer at_new');
});

test('proxy: 401 без refresh-токена -> один запрос, без обновления', async () => {
  const calls = [];
  const cf = createCfProxy({
    oauth: { clientId: 'abc' },
    fetchImpl: recordingFetch(calls, () => jsonResponse({ success: false }, 401)),
  });
  const res = fakeRes();
  const req = {
    method: 'GET', query: { path: '/accounts' },
    headers: { 'x-warpgen': '1' }, cookies: { cf_tok: 'at' }, body: undefined,
  };
  await cf.proxy(req, res);
  assert.equal(res._out.statusCode, 401);
  const apiCalls = calls.filter((c) => c.url.includes('client/v4/'));
  assert.equal(apiCalls.length, 1);
});

test('oauthExchange: userinfo с account_id -> кука cf_acc', async () => {
  const calls = [];
  const cf = createCfProxy({
    oauth: { clientId: 'abc', redirectUri: 'https://warpgen.jaykai.ch/oauth-callback' },
    fetchImpl: recordingFetch(calls, (call) => {
      if (call.url.includes('oauth2/token')) {
        return jsonResponse({ access_token: 'at123', refresh_token: 'rt456' });
      }
      if (call.url.includes('oauth2/userinfo')) {
        return jsonResponse({ account_id: ACCOUNT });
      }
      return jsonResponse({});
    }),
  });
  const res = fakeRes();
  await cf.oauthExchange({ body: { code: 'c1', code_verifier: 'v1' } }, res);
  assert.equal(res._out.statusCode, 200);
  assert.ok(cookie(res).some((c) => c.startsWith(`cf_acc=${ACCOUNT}`) && c.includes('HttpOnly')));
  assert.ok(calls.some((c) => c.url.includes('oauth2/userinfo')));
});

test('proxy: GET список воркеров и memberships разрешены', async () => {
  const cf = createCfProxy({ fetchImpl: () => jsonResponse({ success: true, result: [] }) });
  const ok = async (method, path) => {
    const res = fakeRes();
    await cf.proxy({
      method, query: { path },
      headers: { 'x-warpgen': '1' }, cookies: { cf_tok: TOKEN }, body: undefined,
    }, res);
    assert.equal(res._out.statusCode, 200, `${method} ${path}`);
  };
  await ok('GET', `/accounts/${ACCOUNT}/workers/scripts`);
  await ok('GET', '/memberships');
});

test('proxy: PUT subdomain разрешён, POST — нет (создание — только PUT)', async () => {
  const calls = [];
  const cf = createCfProxy({ fetchImpl: recordingFetch(calls, () => jsonResponse({ success: true, result: { subdomain: 'abc' } })) });
  const req = (method) => ({
    method, query: { path: `/accounts/${ACCOUNT}/workers/subdomain` },
    headers: { 'x-warpgen': '1' }, cookies: { cf_tok: TOKEN }, body: undefined,
  });
  const res1 = fakeRes();
  await cf.proxy(req('PUT'), res1);
  assert.equal(res1._out.statusCode, 200);
  const res2 = fakeRes();
  await cf.proxy(req('POST'), res2);
  assert.equal(res2._out.statusCode, 404);
});
