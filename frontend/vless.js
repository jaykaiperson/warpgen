// vless.js — VLESS XHTTP панель. Всё на клиенте:
//   • вход через официальный OAuth Cloudflare (PKCE),
//   • деплой мини-воркера на АККАУНТ пользователя через stateless-прокси,
//   • генерация vless:// ссылки в браузере (никаких данных на сервере).
// Токены живут только в HttpOnly-куки на устройстве пользователя.
'use strict';

import {
  buildVlessLink, genUuid, genPath, genScriptName, genSubdomain,
  pickIp, pickPort, pickFingerprint, PROFILE_NAME,
} from './vless-format.js';
import { qrDataUrl } from './qr.js';

const $ = (id) => document.getElementById(id);

const el = {
  state: $('cf-state'),
  loginOpen: $('cf-login-open'),
  logout: $('cf-logout'),
  modal: $('cf-login-modal'),
  modalClose: $('cf-login-close'),
  cancel: $('cf-login-cancel'),
  oauth: $('cf-oauth'),
  gen: $('vless-generate'),
  status: $('vless-status'),
  error: $('vless-error'),
  result: $('vless-result'),
  link: $('vless-link'),
  copy: $('vless-copy'),
  download: $('vless-download'),
  qr: $('vless-qr'),
  json: $('vless-json'),
  indicator: $('cf-status'),
  menu: $('cf-menu'),
  deleteWorkers: $('cf-delete-workers'),
};

let accountId = null;
let lastLink = null;

// ---------------------------------------------------------------- small bits
const setStatus = (text) => { el.status.textContent = text; el.status.hidden = !text; };
const setError = (text) => { el.error.textContent = text; el.error.hidden = !text; };

function setIndicator(on) {
  if (el.indicator) {
    el.indicator.hidden = !on;
    el.indicator.classList.toggle('ok', !!on);
  }
}

async function cfStatus() {
  const r = await fetch('/api/cf/status').then((x) => x.json()).catch(() => ({}));
  accountId = r.account || accountId;
  return !!r.authed;
}

// stateless прокси к Cloudflare API (путь — в query, метод — сам запрос)
async function cfCall(method, path, body, headers = {}) {
  const res = await fetch('/api/cf/proxy?path=' + encodeURIComponent(path), {
    method,
    headers: Object.assign({ 'X-Warpgen': '1' }, headers),
    body: body || undefined,
  });
  let json = {};
  try { json = await res.json(); } catch { /* пустое тело */ }
  return { status: res.status, json };
}

const ERR_MSG = {
  401: 'токен недействителен — войди заново',
  403: 'не хватает прав — выйди и войди заново',
  429: 'cloudflare ограничивает запросы — подожди минуту',
  502: 'cloudflare не ответил, попробуй ещё раз',
};

const OUR_SCRIPT = /^w[0-9a-f]{8}$/;

function scriptNames(res) {
  const rows = res.json?.result;
  if (!Array.isArray(rows)) return [];
  return rows.map((s) => (typeof s === 'string' ? s : s?.id || s?.name || '')).filter(Boolean);
}

async function resolveAccount() {
  if (accountId) return accountId;
  const fromStatus = await cfStatus();
  if (accountId) return accountId;
  if (!fromStatus) return null;

  const acc = await cfCall('GET', '/accounts');
  if (acc.status === 401) {
    authKill(acc);
    return null;
  }
  if (acc.status === 200 && Array.isArray(acc.json.result) && acc.json.result.length) {
    accountId = acc.json.result[0].id;
    return accountId;
  }
  const mem = await cfCall('GET', '/memberships');
  if (mem.status === 401) {
    authKill(mem);
    return null;
  }
  if (mem.status === 200 && Array.isArray(mem.json.result)) {
    const id = mem.json.result[0]?.account?.id || mem.json.result[0]?.account_id;
    if (id) {
      accountId = id;
      return accountId;
    }
  }
  return null;
}
function cfError(res, fallback) {
  return res.json?.error || ERR_MSG[res.status] || fallback || 'не получилось, попробуй ещё раз';
}

// 401 = токен умер: сбрасываем куки и состояние, чтобы не висел липкий «✔ Cloudflare»
function authKill(res) {
  if (res.status === 401) {
    doLogout();
    refreshAuthState();
    throw new Error('токен недействителен — войди заново');
  }
  return res;
}

// ---------------------------------------------------------------- auth
function openModal() {
  el.modal.hidden = false;
  refreshOAuthAvailability();
}
function closeModal() {
  el.modal.hidden = true;
}

function refreshAuthState() {
  cfStatus().then((authed) => {
    if (el.gen) el.gen.disabled = !authed;
    if (el.state) {
      el.state.textContent = authed
        ? 'Вход есть — можно сделать конфиг.'
        : 'Ещё не вошёл.';
    }
    if (el.loginOpen) el.loginOpen.hidden = authed;
    if (el.logout) el.logout.hidden = !authed;
    setIndicator(authed);
    if (!authed) closeMenu();
  });
}

function closeMenu() {
  if (el.menu) el.menu.hidden = true;
}

function toggleMenu(e) {
  if (e) e.stopPropagation();
  if (!el.menu || !el.indicator || el.indicator.hidden) return;
  el.menu.hidden = !el.menu.hidden;
}

async function doLogout() {
  closeMenu();
  await fetch('/api/cf/logout', { method: 'POST', headers: { 'X-Warpgen': '1' } }).catch(() => {});
  accountId = null;
  lastLink = null;
  refreshAuthState();
}

async function deleteWorkers() {
  closeMenu();
  setError('');
  setStatus('Ищу воркеры warpgen…');
  try {
    const id = await resolveAccount();
    if (!id) throw new Error('сначала войди через Cloudflare');
    const accHdr = { 'X-Cf-Account': id };
    const listed = await cfCall('GET', `/accounts/${id}/workers/scripts`, undefined, accHdr);
    if (listed.status === 401) authKill(listed);
    if (listed.status !== 200) throw new Error(cfError(listed, 'не удалось получить список воркеров'));
    const ours = scriptNames(listed).filter((n) => OUR_SCRIPT.test(n));
    if (!ours.length) {
      setStatus('');
      setError('воркеров warpgen на аккаунте нет');
      return;
    }
    let ok = 0;
    for (const name of ours) {
      const del = await cfCall('DELETE', `/accounts/${id}/workers/scripts/${name}`, undefined, accHdr);
      if (del.status === 200) ok++;
    }
    setStatus(ok === ours.length
      ? `удалил ${ok} ${ok === 1 ? 'воркер' : 'воркеров'}`
      : `удалил ${ok} из ${ours.length} — остальные не вышло`);
  } catch (err) {
    setStatus('');
    setError(err.message || 'не удалось удалить воркеры');
  }
}

// ---------------------------------------------------------------- oauth (PKCE)
const randB64url = (n = 48) => {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const sha256B64url = async (s) => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// старт OAuth: verifier+redirect прячем в sessionStorage и уходим на consent-экран
async function doOAuthLogin() {
  if (!el.oauth) return;
  const cfg = await fetch('/api/cf/oauth').then((r) => r.json()).catch(() => ({}));
  if (!cfg.auth_url) return;
  const state = randB64url(16);
  const verifier = randB64url(48);
  const code_challenge = await sha256B64url(verifier);
  sessionStorage.setItem('cfpkce_' + state, JSON.stringify({
    verifier,
    redirect: location.pathname + location.search,
  }));
  const u = new URL(cfg.auth_url);
  u.searchParams.set('state', state);
  u.searchParams.set('code_challenge', code_challenge);
  location.href = u.href;
}

// кнопку OAuth делаем активной, только если сервер настроен (есть client_id)
async function refreshOAuthAvailability() {
  if (!el.oauth) return;
  const cfg = await fetch('/api/cf/oauth').then((r) => r.json()).catch(() => ({}));
  const ready = !!cfg.client_id;
  el.oauth.disabled = !ready;
  el.oauth.textContent = ready ? 'Войти через Cloudflare' : 'Вход пока недоступен';
  el.oauth.title = ready
    ? 'Официальный вход: consent-экран Cloudflare покажет запрашиваемые права'
    : 'OAuth ещё не настроен на сервере — попробуй позже';
}

// ---------------------------------------------------------------- deploy
async function deploy() {
  setError('');
  setStatus('Проверяю токен…');
  if (el.gen) el.gen.disabled = true; // защита от двойного клика / повторного входа
  el.result.hidden = true; // не оставляем старый «Конфиг готов» на экране при неудаче
  if (el.qr) el.qr.hidden = true;
  const authed = await cfStatus();
  if (!authed) {
    setStatus('');
    setError('сначала войди через Cloudflare');
    refreshAuthState();
    if (el.gen) el.gen.disabled = false;
    return;
  }

  try {
    // 1) аккаунт: из куки/userinfo, иначе GET /accounts, иначе memberships.
    // OAuth-токен часто отвечает 403 на GET /accounts — это не «нет прав на воркеры».
    setStatus('Читаю аккаунт…');
    const id = await resolveAccount();
    if (!id) throw new Error('токен не видит аккаунтов — выйди и войди заново');
    const accHdr = { 'X-Cf-Account': id };

    // 2) workers.dev-сабдомен аккаунта (если ещё нет — создаём через PUT)
    setStatus('Проверяю workers.dev…');
    let sub = null;
    const got = await cfCall('GET', `/accounts/${accountId}/workers/subdomain`, undefined, accHdr);
    if (got.status === 200 && got.json?.result?.subdomain) {
      sub = got.json.result.subdomain;
    } else {
      const made = await cfCall('PUT', `/accounts/${accountId}/workers/subdomain`,
        JSON.stringify({ subdomain: genSubdomain() }),
        Object.assign({ 'Content-Type': 'application/json' }, accHdr));
      if (made.status === 200 && made.json?.result?.subdomain) {
        sub = made.json.result.subdomain;
      } else {
        // PUT мог не пройти, если субдомен уже есть (гонка/уже создан) — перечитываем
        const again = await cfCall('GET', `/accounts/${accountId}/workers/subdomain`, undefined, accHdr);
        sub = again.status === 200 ? (again.json?.result?.subdomain || null) : null;
      }
      if (!sub) throw new Error(cfError(made, 'не удалось настроить workers.dev'));
    }

    // 3) параметры конфига — всё рождается в браузере
    const uuid = genUuid();
    const path = genPath();
    const scriptName = genScriptName();
    const wr = await fetch('/vless-worker.js');
    if (!wr.ok) throw new Error('не удалось загрузить воркер с сайта');
    const workerSrc = await wr.text();

    // 4) деплой воркера (multipart: metadata + index.js)
    setStatus('Деплою воркер на твой аккаунт…');
    const meta = {
      main_module: 'index.js',
      compatibility_date: '2026-08-01',
      bindings: [
        { name: 'UUID', type: 'plain_text', value: uuid },
        { name: 'PATH', type: 'plain_text', value: path },
      ],
    };
    const fd = new FormData();
    fd.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }), 'metadata');
    fd.append('index.js', new Blob([workerSrc], { type: 'application/javascript+module' }), 'index.js');

    const dep = authKill(await cfCall('PUT', `/accounts/${accountId}/workers/scripts/${scriptName}`,
      fd, Object.assign({ 'X-Cf-Script': scriptName }, accHdr)));
    if (dep.status !== 200 || !dep.json?.success) {
      throw new Error(cfError(dep, 'не удалось задеплоить воркер'));
    }

    // 5) подчистка: удаляем предыдущий воркер (из куки), чтобы не копились
    const oldName = document.cookie
      .split('; ').find((c) => c.startsWith('cf_script='))?.split('=')[1];
    if (oldName && oldName !== scriptName) {
      await cfCall('DELETE', `/accounts/${accountId}/workers/scripts/${oldName}`, undefined, accHdr)
        .catch(() => {});
    }

    // 6) собираем ссылку
    const host = `${scriptName}.${sub}.workers.dev`;
    const link = buildVlessLink({
      uuid,
      host,
      address: pickIp(),     // 优选IP: коннектимся на «чистый» anycast-адрес
      port: pickPort(),
      path,
      fingerprint: pickFingerprint(),
      name: PROFILE_NAME,
    });
    lastLink = link;

    // 7) показываем
    el.link.value = link;
    el.json.textContent = JSON.stringify(
      {
        имя: PROFILE_NAME,
        uuid,
        endpoint: host,
        path,
        sni: host,
        протокол: 'VLESS + XHTTP (stream-one)',
        egress: 'напрямую через Cloudflare (TCP)',
      },
      null, 2,
    );
    // QR рисуем в браузере: ссылка содержит UUID-ключ воркера, и она не должна
    // транзитом проходить через сервер (и попадать в логи Caddy).
    try {
      el.qr.src = qrDataUrl(link);
      el.qr.hidden = false;
    } catch { el.qr.hidden = true; }

    setStatus('');
    el.result.hidden = false;
    el.result.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    setStatus('');
    setError('VLESS: ' + (err.message || 'что-то пошло не так'));
  } finally {
    if (el.gen) el.gen.disabled = false;
  }
}

// ---------------------------------------------------------------- clipboard
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // старый путь: textarea + execCommand (Firefox/Safari, нет clipboard-write)
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

// ---------------------------------------------------------------- wiring
function wire() {
  if (el.loginOpen) el.loginOpen.addEventListener('click', openModal);
  if (el.modalClose) el.modalClose.addEventListener('click', closeModal);
  if (el.cancel) el.cancel.addEventListener('click', closeModal);
  if (el.oauth) el.oauth.addEventListener('click', doOAuthLogin);
  if (el.logout) el.logout.addEventListener('click', doLogout);
  if (el.indicator) el.indicator.addEventListener('click', toggleMenu);
  if (el.deleteWorkers) el.deleteWorkers.addEventListener('click', deleteWorkers);
  document.addEventListener('click', (e) => {
    if (!el.menu || el.menu.hidden) return;
    if (el.menu.contains(e.target) || el.indicator?.contains(e.target)) return;
    closeMenu();
  });
  if (el.gen) el.gen.addEventListener('click', deploy);

  if (el.copy) {
    el.copy.addEventListener('click', async () => {
      if (!lastLink) return;
      const ok = await copyText(lastLink);
      const old = el.copy.textContent;
      el.copy.textContent = ok ? '// в буфере' : 'не удалось скопировать — выдели ссылку вручную';
      setTimeout(() => { el.copy.textContent = old; }, 3000);
    });
  }
  if (el.download) {
    el.download.addEventListener('click', () => {
      if (!lastLink) return;
      const blob = new Blob([lastLink], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'warp-vless.txt';
      a.click();
      URL.revokeObjectURL(a.href);
    });
  }

  // клик по пустой подложке модалки = закрыть
  if (el.modal) el.modal.addEventListener('click', (e) => { if (e.target === el.modal) closeModal(); });

  refreshOAuthAvailability();
  refreshAuthState();
}

wire();
