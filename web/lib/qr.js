export function waitForQrcode(ms = 4000) {
  if (typeof window === 'undefined') return Promise.reject(new Error('qr'));
  if (window.qrcode) return Promise.resolve(window.qrcode);
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const finish = (ok) => {
      if (window.qrcode) resolve(window.qrcode);
      else if (!ok) reject(new Error('qr'));
    };
    const tick = () => {
      if (window.qrcode) return resolve(window.qrcode);
      if (Date.now() - start > ms) return reject(new Error('qr'));
      requestAnimationFrame(tick);
    };
    let script = document.querySelector('script[src="/qrcode-gen.js"]');
    if (!script) {
      script = document.createElement('script');
      script.src = '/qrcode-gen.js';
      script.onload = () => finish(true);
      script.onerror = () => reject(new Error('qr'));
      document.head.appendChild(script);
    }
    tick();
  });
}

export function qrDataUrl(text, pixelSize = 840) {
  const qrcode = typeof window !== 'undefined' ? window.qrcode : null;
  if (!qrcode) throw new Error('qr');
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const module = Math.max(2, Math.floor(pixelSize / n));
  const size = n * module;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (qr.isDark(r, c)) ctx.fillRect(c * module, r * module, module, module);
    }
  }
  return canvas.toDataURL('image/png');
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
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
