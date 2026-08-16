// warp:// — один ванильный файл, без зависимостей.
// Тексты вписаны прямо в html; здесь только поведение.
'use strict';

(() => {
  const $ = (id) => document.getElementById(id);

  const generateBtn = $('generate');
  const statusEl = $('status');
  const errorEl = $('error');
  const resultEl = $('result');
  const qr = $('qr');
  const confPre = $('conf');
  const copyBtn = $('copy');
  const downloadBtn = $('download');
  const vpnLink = $('vpn-link');

  const protocolBtns = Array.from(document.querySelectorAll('[data-protocol]'));
  const tabBtns = Array.from(document.querySelectorAll('.tabs [data-tab]'));

  const family = 'ipv4';
  let junk = true;
  let lastResult = null;
  let protocol = 'awg';     // 'awg' | 'wg' — протокол
  let activeTab = 'config'; // config | plainConfig | clashConfig — формат

  const NAME = { config: 'warp.conf', plainConfig: 'warp-wg.conf', clashConfig: 'warp-clash.yaml' };

  const setStatus = (text) => {
    statusEl.textContent = text;
    statusEl.hidden = !text;
  };
  const setError = (text) => {
    errorEl.textContent = text;
    errorEl.hidden = !text;
  };

  // --- режим: AmneziaWG (по умолчанию) / VLESS ---
  // VLESS — отдельная панель (#vless-panel), её логикой рулит vless.js;
  // здесь только переключаем видимость и прячем awg-секции из vless-режима.
  const modeBtns = Array.from(document.querySelectorAll('[data-mode]'));
  const awgForm = $('awg-form');
  const vlessPanel = $('vless-panel');
  const setupEl = $('setup');

  function setMode(mode) {
    modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    if (awgForm) awgForm.hidden = mode !== 'awg';
    if (vlessPanel) vlessPanel.hidden = mode !== 'vless';
    if (setupEl) setupEl.hidden = mode !== 'awg';
    if (resultEl) resultEl.hidden = mode !== 'awg' || !lastResult;
  }

  modeBtns.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  // --- генерация ---
  async function generate() {
    generateBtn.disabled = true;
    setError('');
    setStatus('Генерю свежий аккаунт warp…');

    try {
      const res = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ family, junk }),
      });
      if (!res.ok) {
        let msg = 'Сервер ответил ошибкой';
        try {
          const j = await res.json();
          if (j && j.error) msg = j.error;
        } catch { /* тело не json */ }
        throw new Error(msg);
      }
      showResult(await res.json());
    } catch (err) {
      setStatus('');
      setError('Не получилось: ' + (err.message || 'что-то пошло не так')
        + (lastResult ? ' (показан предыдущий конфиг)' : ''));
    } finally {
      generateBtn.disabled = false;
    }
  }

  const currentConfig = () => (lastResult ? lastResult[activeTab] : '');

  function showResult(data) {
    lastResult = data;
    setStatus('');
    vpnLink.href = data.vpn_uri;
    // выбор формата (amneziawg / wireguard) из #form уже лежит в activeTab —
    // не сбрасываем его: что выбрал до генерации, то и показываем
    setTab();
    resultEl.hidden = false;
    resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function setTab() {
    protocolBtns.forEach((b) => b.classList.toggle('active', b.dataset.protocol === protocol));
    // формат-табы: только пара под выбранный протокол (clash общий)
    tabBtns.forEach((b) => {
      const allowed = b.dataset.tab === 'clashConfig'
        || (b.dataset.tab === 'config') === (protocol === 'awg');
      b.hidden = !allowed;
      b.classList.toggle('active', b.dataset.tab === activeTab);
    });
    confPre.textContent = currentConfig();
    // QR всегда соответствует выбранному формату: amnezia — с junk/i1,
    // wireguard — без обфускации
    if (lastResult) {
      qr.src = lastResult.qr_data_uris[activeTab];
    } else {
      qr.removeAttribute('src'); // пустой src = лишний GET страницы как «картинки»
    }
    // глубокая ссылка vpn:// работает только для amnezia-конфига
    vpnLink.hidden = activeTab !== 'config';
  }

  tabBtns.forEach((b) => b.addEventListener('click', () => {
    if (b.hidden) return; // этот формат не входит в пару под текущий протокол
    activeTab = b.dataset.tab;
    setTab();
  }));

  protocolBtns.forEach((b) => b.addEventListener('click', () => {
    protocol = b.dataset.protocol;
    activeTab = protocol === 'awg' ? 'config' : 'plainConfig';
    setTab();
  }));

  // --- копировать → «// в буфере» на 3 сек ---
  copyBtn.addEventListener('click', async () => {
    if (!lastResult) return;
    const text = currentConfig();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    copyBtn.textContent = '// в буфере';
    setTimeout(() => { copyBtn.textContent = 'Копировать'; }, 3000);
  });

  // --- скачать .conf / .yaml ---
  downloadBtn.addEventListener('click', () => {
    if (!lastResult) return;
    const blob = new Blob([currentConfig()], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = NAME[activeTab];
    a.click();
    URL.revokeObjectURL(a.href);
  });

  // --- vpn:// (до генерации не должна скакать наверх) ---
  vpnLink.addEventListener('click', (e) => {
    if (!lastResult) e.preventDefault();
  });

  generateBtn.addEventListener('click', generate);

  // --- переключатель инструкций установки (AmneziaWG / AmneziaVPN) ---
  const setupBtns = Array.from(document.querySelectorAll('[data-setup]'));
  const setupBlocks = Array.from(document.querySelectorAll('.setup-block'));

  setupBtns.forEach((b) => b.addEventListener('click', () => {
    setupBtns.forEach((x) => x.classList.toggle('active', x === b));
    setupBlocks.forEach((s) => { s.hidden = s.id !== 'setup-' + b.dataset.setup; });
  }));
})();
