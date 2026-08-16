'use strict';

// проверка ipv6 на сети пользователя
(() => {
  const btn = document.getElementById('check-ipv6');
  const result = document.getElementById('ipv6-result');
  const IPV6_TEXT_URL = 'https://ipv6.icanhazip.com'; // отдаёт голый ipv6-адрес
  const IPV6_PROBE_URL = 'https://api6.ipify.org'; // второй v6-only эндпоинт
  // 6s: медленный сотовый/спутниковый канал может уложиться в 4s, но не в 8 —
  // короткий таймаут давал бы ложное «нет IPv6» на рабочей сети
  const TIMEOUT_MS = 6000;

  const setResult = (text, ok) => {
    result.textContent = text;
    result.className = ok ? 'status' : 'err';
  };

  // перепроверка без CORS: если запрос дошёл до v6-only хоста — ipv6 есть
  async function probeIpv6() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      await fetch(IPV6_PROBE_URL, { mode: 'no-cors', signal: ctrl.signal });
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer); // таймер чистим всегда, иначе мёртвый abort на 6s
    }
  }

  async function checkIpv6() {
    btn.disabled = true;
    result.hidden = false;
    setResult('Проверяю…', true);

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(IPV6_TEXT_URL, { signal: ctrl.signal });
      if (!res.ok) throw new Error('status ' + res.status);
      const ip = (await res.text()).trim();
      setResult('IPv6 работает!!! (' + ip + ') — выбирай протокол IPv6!', true);
    } catch {
      // fetch мог упасть из-за CORS/сети — перепроверяем no-cors-пробой
      if (await probeIpv6()) {
        setResult('IPv6 работает!!! — выбирай протокол IPv6!', true);
      } else {
        setResult('IPv6 на этой сети нет :*( — выбирай протокол IPv4', false);
      }
    } finally {
      clearTimeout(timer);
      btn.disabled = false;
    }
  }

  btn.addEventListener('click', checkIpv6);
  checkIpv6(); // автопроверка при открытии страницы
})();
