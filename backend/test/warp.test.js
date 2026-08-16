// warp.test.js — reserved bytes + registration parser.
// config.client_id — это 3 reserved-байта на проводе (не UUID регистрации).
import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { reservedFromClientId, parseRegistration } from '../src/warp.js';

test("reservedFromClientId('YvDS') -> [98, 240, 210]", () => {
  assert.deepEqual(reservedFromClientId('YvDS'), { b64: 'YvDS', bytes: [98, 240, 210] });
});

test('reservedFromClientId: known real client_ids from the API', () => {
  assert.deepEqual(reservedFromClientId('6Tjl').bytes, [233, 56, 229]);
  assert.deepEqual(reservedFromClientId('VYX7').bytes, [85, 133, 251]);
  assert.deepEqual(reservedFromClientId('lzaY').bytes, [151, 54, 152]);
});

test('reservedFromClientId rejects garbage', () => {
  assert.equal(reservedFromClientId(null), null);
  assert.equal(reservedFromClientId(''), null);
  assert.equal(reservedFromClientId('a'), null); // 1 байт после decode
  assert.equal(reservedFromClientId('aGVsbG8='), null); // 5 байт
  assert.equal(reservedFromClientId('###'), null); // не base64
});

// Реалистичный ответ CF API: обёртка result + config.client_id + interface + peer.
function fakeRegBody({ clientId = 'YvDS', warpEnabled = false, gzip = true } = {}) {
  const json = {
    result: {
      id: '11111111-2222-3333-4444-555555555555',
      token: 'fake-token-not-a-wg-key',
      warp_enabled: warpEnabled,
      config: {
        client_id: clientId,
        interface: {
          addresses: { v4: '172.16.0.2', v6: '2606:4700:110:826b:2202:3a24:a80b:2bfe' },
          mtu: 1280,
        },
        peers: [
          {
            public_key: 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
            endpoint: { host: '162.159.192.4', port: 2408 },
          },
        ],
      },
    },
  };
  const buf = Buffer.from(JSON.stringify(json), 'utf8');
  return gzip ? gzipSync(buf) : buf;
}

test('parseRegistration: unwraps result, gzip or plain, extracts reserved', () => {
  for (const gzip of [true, false]) {
    const reg = parseRegistration(fakeRegBody({ gzip }));
    assert.equal(reg.id, '11111111-2222-3333-4444-555555555555');
    assert.equal(reg.token, 'fake-token-not-a-wg-key');
    assert.equal(reg.warpEnabled, false);
    assert.deepEqual(reg.reserved, { b64: 'YvDS', bytes: [98, 240, 210] });
    assert.equal(reg.addressV4, '172.16.0.2');
    assert.equal(reg.addressV6, '2606:4700:110:826b:2202:3a24:a80b:2bfe');
    assert.equal(reg.mtu, 1280);
    assert.equal(reg.peerPublicKey, 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=');
    assert.equal(reg.endpointHost, '162.159.192.4');
    assert.equal(reg.endpointPort, 2408);
  }
});

test('parseRegistration: warp_enabled passes through', () => {
  assert.equal(parseRegistration(fakeRegBody({ warpEnabled: true })).warpEnabled, true);
});

test('parseRegistration: v6 missing -> addressV6 null', () => {
  const json = {
    id: 'x', token: 't', warp_enabled: true,
    config: {
      client_id: 'YvDS',
      interface: { addresses: { v4: '172.16.0.2' } },
      peers: [{ public_key: 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=', endpoint: {} }],
    },
  };
  const reg = parseRegistration(Buffer.from(JSON.stringify(json), 'utf8'));
  assert.equal(reg.addressV6, null);
  assert.equal(reg.addressV4, '172.16.0.2');
  assert.equal(reg.warpEnabled, true);
});

test('parseRegistration: garbage -> WARP_BAD', () => {
  assert.throws(() => parseRegistration(Buffer.from('не json', 'utf8')), (e) => e.code === 'WARP_BAD');
});
