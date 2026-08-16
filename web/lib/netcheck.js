async function timedFetch(url, ms, cors) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const r = await fetch(url, {
      cache: 'no-store',
      mode: cors ? 'cors' : 'no-cors',
      signal: ctrl.signal,
    });
    const msDone = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
    if (cors) {
      const text = r.status === 200 ? await r.text().catch(() => '') : '';
      return { ok: r.status === 200 || r.status === 204, status: r.status, ms: msDone, text };
    }
    return { ok: true, status: 0, ms: msDone, text: '' };
  } catch {
    return {
      ok: false,
      status: 0,
      ms: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0),
      text: '',
    };
  } finally {
    clearTimeout(t);
  }
}

function checkUdpStun() {
  return new Promise((resolve) => {
    if (typeof RTCPeerConnection === 'undefined') return resolve('unknown');
    let pc;
    const done = (v) => {
      try { pc && pc.close(); } catch { /* */ }
      resolve(v);
    };
    const t = setTimeout(() => done('unknown'), 4500);
    try {
      pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      pc.createDataChannel('p');
      pc.onicecandidate = (e) => {
        const c = (e.candidate && e.candidate.candidate) || '';
        if (/typ srflx/.test(c) || /typ relay/.test(c)) {
          clearTimeout(t);
          done('ok');
        }
      };
      pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(() => {
        clearTimeout(t);
        done('unknown');
      });
    } catch {
      clearTimeout(t);
      done('unknown');
    }
  });
}

export async function checkUserNetwork() {
  const [ipv4, ipv6, udp] = await Promise.all([
    timedFetch('https://ipv4.icanhazip.com', 4000, true),
    timedFetch('https://ipv6.icanhazip.com', 4000, true),
    checkUdpStun(),
  ]);
  const udpOk = udp !== 'blocked';
  const ipv4Ok = ipv4.ok && udpOk;
  const ipv6Ok = ipv6.ok && udpOk;
  return {
    ipv4: ipv4.ok,
    ipv6: ipv6.ok,
    ipv6addr: ipv6.ok ? String(ipv6.text || '').trim() : '',
    udp,
    ipv4Ok,
    ipv6Ok,
    canVpn: ipv4Ok || ipv6Ok,
  };
}
