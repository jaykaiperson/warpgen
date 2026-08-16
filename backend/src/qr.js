// qr.js — server-side QR as a PNG data URI (universally renderable and scannable;
// SVG data URIs misbehave in some WebViews and cameras). Content is the RAW
// config text — AmneziaVPN's scanner imports it; vpn:// in a QR gets rejected.
// ECC L (max capacity → fewest modules for the long conf), margin 4 (quiet zone).

import QRCode from 'qrcode';

const QUIET_ZONE_MODULES = 4;

export async function qrDataUrl(text) {
  // toDataURL() yields PNG, which every browser renders and every camera reads.
  return QRCode.toDataURL(text, {
    errorCorrectionLevel: 'L',
    margin: QUIET_ZONE_MODULES,
    // 1110 = 6px/модуль (v40: 177+8 margin). Проверено декодерами (jsqr+ZXing):
    // на 960px сетка модулей не попадает в пиксели и v40 не читается ни одним;
    // 1110 читается обоими и почти 1:1 с показом 420px на DPR~2.75.
    width: 1110,
    color: { dark: '#141414', light: '#ffffff' },
  });
}
