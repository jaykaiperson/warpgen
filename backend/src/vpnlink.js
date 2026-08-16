// vpnlink.js — vpn:// deep link (AmneziaVPN one-tap import).
// Payload: base64url( uint32BE(originalLength) + deflate(originalText) ).
// (zlib.deflateSync wraps in zlib format; AmneziaVPN expects zlib inflate.)

import { deflateSync } from 'node:zlib';

export function buildVpnLink(confText) {
  const text = Buffer.from(confText, 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(text.length, 0);
  const payload = Buffer.concat([len, deflateSync(text)]);
  return 'vpn://' + payload.toString('base64url');
}
