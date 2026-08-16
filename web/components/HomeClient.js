'use client';

import { useEffect, useState } from 'react';
import { qrDataUrl, copyText } from '../lib/qr.js';
import { loadAwg, saveAwg } from '../lib/persist.js';
import { checkUserNetwork } from '../lib/netcheck.js';

export default function HomeClient() {
  const [family, setFamily] = useState('ipv4');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [awg, setAwg] = useState(null);
  const [tab, setTab] = useState('config');
  const [net, setNet] = useState(null);
  const checking = net == null;
  const locked = checking || busy;

  useEffect(() => {
    const saved = loadAwg();
    if (saved) {
      const qr_data_uris = {};
      try { qr_data_uris.config = qrDataUrl(saved.config); } catch { /* */ }
      try { if (saved.clashConfig) qr_data_uris.clashConfig = qrDataUrl(saved.clashConfig); } catch { /* */ }
      setAwg({ ...saved, qr_data_uris });
    }
    checkUserNetwork().then((n) => {
      setNet(n);
      if (n.ipv4Ok) setFamily('ipv4');
      else if (n.ipv6Ok) setFamily('ipv6');
    }).catch(() => {
      setNet({
        ipv4: true, ipv6: false, ipv4Ok: true, ipv6Ok: false, canVpn: true, udp: 'unknown',
      });
      setFamily('ipv4');
    });
  }, []);

  async function generate() {
    setBusy(true);
    setError('');
    setStatus('Делаю VPN…');
    try {
      const res = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ family, junk: true }),
      });
      if (!res.ok) {
        let msg = 'Не получилось';
        try { const j = await res.json(); if (j?.error) msg = j.error; } catch { /* */ }
        throw new Error(msg);
      }
      const data = await res.json();
      setAwg(data);
      setTab('config');
      setStatus('');
      saveAwg(data);
    } catch (e) {
      setStatus('');
      setError(e.message || 'Не получилось');
    } finally {
      setBusy(false);
    }
  }

  const awgText = awg ? awg[tab] : '';
  const canVpn = !checking && !!net?.canVpn;
  const checkClass = checking ? ' is-checking' : canVpn ? ' status-ok' : ' status-bad';
  const checkText = checking
    ? 'Проверяю сеть — подожди, это важно'
    : canVpn
      ? 'Всё работает, можно генерировать QR'
      : 'Ничего не работает';
  const starOn = checking ? null : (net.ipv4Ok ? 'ipv4' : net.ipv6Ok ? 'ipv6' : null);
  const ipv4Off = locked || (!checking && !net.ipv4Ok);
  const ipv6Off = locked || (!checking && !net.ipv6Ok);

  return (
    <>
      <p className="mute">Бесплатный обход российской интернет-цензуры</p>
      <div className="divider" aria-hidden="true"><span>✦</span></div>

      <p className={'status check-line' + checkClass}>
        {checking && <span className="spinner" aria-hidden="true" />}
        <span>{checkText}</span>
      </p>

      <p className="field">
        <span>Протокол:</span>
        <span className="chips">
          <button
            type="button"
            className={'chip' + (family === 'ipv4' ? ' active' : '')}
            disabled={ipv4Off}
            onClick={() => setFamily('ipv4')}
          >
            {starOn === 'ipv4' ? '★ ' : ''}IPv4
          </button>
          <button
            type="button"
            className={'chip' + (family === 'ipv6' ? ' active' : '')}
            disabled={ipv6Off}
            onClick={() => setFamily('ipv6')}
          >
            {starOn === 'ipv6' ? '★ ' : ''}IPv6
          </button>
        </span>
      </p>
      <p className="hint">
        {checking
          ? 'Сначала проверяю, какая сеть у тебя открывается.'
          : net.ipv4Ok
            ? 'IPv4 работает — его и берём. IPv6 можно выбрать вручную, если вдруг не откроется.'
            : net.ipv6Ok
              ? 'IPv4 здесь не работает, поэтому выбран IPv6.'
              : 'Ни IPv4, ни IPv6 для этого VPN не проходят. На этой сети, скорее всего, не откроется.'}
      </p>

      <p>
        <button type="button" className="btn" disabled={locked || !canVpn} onClick={generate}>
          {busy ? 'Делаю…' : 'Сгенерировать QR'}
        </button>
      </p>
      {status && !checking && <p className="status">{status}</p>}
      {error && <p className="err">{error}</p>}

      {awg && (
        <section>
          <h2>Готово</h2>
          <p className="hint">
            Скачай приложение AmneziaWG, нажми плюс и наведи камеру на картинку. Введи любое название для профиля.
          </p>
          {awg.qr_data_uris?.[tab] && <img className="qr" alt="QR" src={awg.qr_data_uris[tab]} width={420} height={420} />}
          <p className="tabs">
            <button type="button" className={tab === 'config' ? 'active' : ''} onClick={() => setTab('config')}>Для телефона</button>
            <button type="button" className={tab === 'clashConfig' ? 'active' : ''} onClick={() => setTab('clashConfig')}>Файл</button>
          </p>
          <pre className="box">{awgText}</pre>
          <p className="actions">
            <button type="button" className="btn" onClick={() => copyText(awgText)}>Скопировать</button>
            <button type="button" className="btn" onClick={() => {
              const a = document.createElement('a');
              a.href = URL.createObjectURL(new Blob([awgText], { type: 'text/plain;charset=utf-8' }));
              a.download = tab === 'config' ? 'fortochka.conf' : 'fortochka.yaml';
              a.click();
              URL.revokeObjectURL(a.href);
            }}>Скачать</button>
            {tab === 'config' && awg.vpn_uri && <a href={awg.vpn_uri}>Открыть в приложении</a>}
          </p>
        </section>
      )}
    </>
  );
}
