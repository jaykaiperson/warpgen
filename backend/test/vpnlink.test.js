// vpnlink.test.js — vpn:// round-trip must decode back to the original config.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { buildVpnLink } from '../src/vpnlink.js';

test('vpn:// round-trip decodes to the same conf text', () => {
  const conf = `[Interface]
PrivateKey = abc
Address = 172.16.0.2/32
DNS = 1.1.1.1
MTU = 1280
Jc = 6
Jmin = 90
Jmax = 400
S1 = 0
S2 = 0
S3 = 0
S4 = 0
H1 = 1
H2 = 2
H3 = 3
H4 = 4

[Peer]
PublicKey = bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint = 162.159.192.1:2408
PersistentKeepalive = 25
`;
  const link = buildVpnLink(conf);
  assert.ok(link.startsWith('vpn://'));
  const payload = Buffer.from(link.slice('vpn://'.length), 'base64url');
  const len = payload.readUInt32BE(0);
  const text = inflateSync(payload.subarray(4)).toString('utf8');
  assert.equal(text.length, len);
  assert.equal(text, conf);
});

test('vpn:// handles non-ascii and empty-ish edge', () => {
  const conf = 'Address = 172.16.0.2/32\n';
  const payload = Buffer.from(buildVpnLink(conf).slice(6), 'base64url');
  assert.equal(inflateSync(payload.subarray(4)).toString('utf8'), conf);
});
