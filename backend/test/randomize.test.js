// randomize.test.js — anti-signature bounds + non-degenerate distribution.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveParams } from '../src/randomize.js';

const MTUS = [1280, 1300, 1350, 1384, 1400, 1420];
const N = 500;

test('junk bounds over 500 runs', () => {
  for (let i = 0; i < N; i++) {
    const p = resolveParams({ junk: true });
    assert.ok(p.junk, 'junk should be set when junk=true');
    // Jc=2 -> handshake FAIL на RU-линии (E2E 2026-08-16); нижняя граница 4 — защита от DPI.
    assert.ok(p.junk.jc >= 4 && p.junk.jc <= 12, `jc=${p.junk.jc}`);
    assert.ok(p.junk.jmin >= 40 && p.junk.jmin <= 160, `jmin=${p.junk.jmin}`);
    assert.ok(p.junk.jmax > p.junk.jmin && p.junk.jmax <= 512, `jmax=${p.junk.jmax} > jmin=${p.junk.jmin}`);
    assert.ok(p.junk.jmax < 1280, 'jmax must stay below min MTU');
    assert.ok(MTUS.includes(p.mtu), `mtu=${p.mtu}`);
    assert.ok(p.keepalive >= 15 && p.keepalive <= 30, `keepalive=${p.keepalive}`);
  }
});

test('port 4500 forces keepalive 15', () => {
  let saw4500 = false;
  for (let i = 0; i < N; i++) {
    const p = resolveParams({ junk: true });
    if (p.endpoint.endsWith(':4500')) {
      saw4500 = true;
      assert.equal(p.keepalive, 15);
    }
  }
  assert.ok(saw4500, 'expected at least one :4500 in 500 runs');
});

test('family ipv6/ipv4 -> всегда v4-эндпоинт (v6-эндпоинты с RU не поднимают handshake; v6 data-plane внутри туннеля)', () => {
  const V4EP = /^\d+\.\d+\.\d+\.\d+:\d+$/;
  for (let i = 0; i < N; i++) {
    const v6 = resolveParams({ family: 'ipv6' });
    assert.ok(V4EP.test(v6.endpoint), `family=ipv6 должен остаться v4 ip:port: ${v6.endpoint}`);
    const v4 = resolveParams({ family: 'ipv4' });
    assert.ok(V4EP.test(v4.endpoint), `ipv4 endpoint must be plain ip:port: ${v4.endpoint}`);
  }
});

test('preset ipv6 не переключает эндпоинт на v6 — тот же рабочий v4-путь', () => {
  const p = resolveParams({ preset: 'ipv6', family: 'ipv4' });
  assert.ok(/^\d+\.\d+\.\d+\.\d+:\d+$/.test(p.endpoint), `endpoint: ${p.endpoint}`);
});

test('junk=false and preset=classic -> no junk', () => {
  assert.equal(resolveParams({ junk: false }).junk, null);
  assert.equal(resolveParams({ preset: 'classic' }).junk, null);
});

test('non-degenerate distribution (без дыр): 500 configs must vary', () => {
  const jcs = new Set(), jmins = new Set(), mtus = new Set(),
        eps = new Set(), dnsFirst = new Set(), kps = new Set();
  for (let i = 0; i < N; i++) {
    const p = resolveParams({ junk: true });
    jcs.add(p.junk.jc); jmins.add(p.junk.jmin); mtus.add(p.mtu);
    eps.add(p.endpoint); dnsFirst.add(p.dns[0]); kps.add(p.keepalive);
  }
  assert.ok(jcs.size > 1, `jc collapsed to ${[...jcs]}`);
  assert.ok(jmins.size > 1, 'jmin collapsed');
  assert.ok(mtus.size > 1, `mtu collapsed to ${[...mtus]}`);
  assert.ok(eps.size > 1, 'endpoint collapsed');
  assert.ok(dnsFirst.size > 1, 'dns order/choice collapsed');
  assert.ok(kps.size > 1, 'keepalive collapsed');
});
