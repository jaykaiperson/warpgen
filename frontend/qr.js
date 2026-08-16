// qr.js — клиентская отрисовка QR-кода (библиотека qrcode-generator, Kazuhiko
// Arase, MIT; подключена как /qrcode-gen.js). Рисуем в браузере, а не через
// /api/qr: vless:// ссылка содержит UUID — ключ доступа к воркеру, и она не
// должна транзитом проходить через сервер (и попадать в логи Caddy).
'use strict';

// qrcode — глобальный UMD-символ из /qrcode-gen.js (классический скрипт: его
// top-level `var qrcode` попадает в window).
function qrDataUrl(text, pixelSize = 840) {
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

export { qrDataUrl };
