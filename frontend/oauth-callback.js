// oauth-callback.js — обработка возврата с consent-экрана Cloudflare:
// меняем одноразовый код на токен (PKCE, verifier из sessionStorage) и уходим
// обратно на главную. Сервер держит токен только в HttpOnly-куки.
'use strict';

const status = document.getElementById('status');

function fail(msg) {
  if (status) {
    status.textContent = 'Не удалось войти: ' + msg;
    status.classList.add('err');
  } else {
    document.title = 'Ошибка входа';
  }
  setTimeout(() => { location.href = '/'; }, 5000);
}

(async () => {
  const q = new URLSearchParams(location.search);
  const code = q.get('code');
  const state = q.get('state');
  const error = q.get('error');

  let saved = null;
  if (state) {
    const raw = sessionStorage.getItem('cfpkce_' + state);
    if (raw) {
      try { saved = JSON.parse(raw); } catch { saved = null; }
    }
    sessionStorage.removeItem('cfpkce_' + state);
  }

  if (error) { fail('вход отменён (' + error + ')'); return; }
  if (!code) { fail('нет кода авторизации'); return; }
  if (!saved || !saved.verifier) {
    fail('не хватает данных для обмена кода — вернись на главную и попробуй ещё раз');
    return;
  }

  try {
    const r = await fetch('/api/cf/oauth-exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: saved.verifier }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { fail(j.error || 'ошибка обмена кода'); return; }
    location.href = saved.redirect || '/';
  } catch {
    fail('cloudflare не ответил');
  }
})();
