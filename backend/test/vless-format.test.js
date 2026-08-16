// vless-format.test.js — клиентская генерация vless://: round-trip, структура
// URI, анти-сигнатурные границы (пулы большие, параметры рандомизированы).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVlessLink, parseVlessLink, genUuid, genPath, genScriptName,
  genSubdomain, randHex, pickIp, pickPort, pickFingerprint,
  CF_IP_POOL, CF_PORTS, FINGERPRINTS, PROFILE_NAME,
} from '../../frontend/vless-format.js';

const N = 200;

test('buildVlessLink -> parseVlessLink round-trip', () => {
  for (let i = 0; i < N; i++) {
    const uuid = genUuid();
    const host = `${genScriptName()}.${genSubdomain()}.workers.dev`;
    const link = buildVlessLink({
      uuid, host,
      address: pickIp(), port: pickPort(), path: genPath(),
      fingerprint: pickFingerprint(),
    });
    const p = parseVlessLink(link);
    assert.ok(p, `link should parse: ${link}`);
    assert.equal(p.uuid, uuid);
    assert.equal(p.mode, 'stream-one', 'xhttp stream-one обязателен для нашего воркера');
    assert.equal(p.security, 'tls');
    assert.equal(p.type, 'xhttp', 'type должен быть xhttp');
    assert.equal(p.sni, host, 'sni = хост воркера (иначе CF не отмаршрутизирует)');
    assert.equal(p.alpn, 'h2', 'xhttp по h2 требует alpn=h2');
    assert.ok(CF_PORTS.includes(p.port), `порт из пула: ${p.port}`);
  }
});

test('URI структура: vless://uuid@ip:port?encryption=none&#имя', () => {
  const link = buildVlessLink({
    uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    host: 'w12345678.a1234567890.workers.dev',
    address: '104.16.1.1', port: 443, path: '/media/xyzabc',
    fingerprint: 'chrome',
  });
  const m = /^vless:\/\/[0-9a-f-]{36}@[^:]+:\d+\?.*#/.exec(link);
  assert.ok(m, `правильный префикс: ${link}`);
  const q = link.slice(link.indexOf('?') + 1, link.indexOf('#'));
  const params = new URLSearchParams(q);
  assert.equal(params.get('encryption'), 'none');
  assert.equal(params.get('type'), 'xhttp');
  assert.equal(params.get('mode'), 'stream-one');
  assert.equal(params.get('fp'), 'chrome');
  assert.equal(params.get('host'), 'w12345678.a1234567890.workers.dev');
});

test('имя профиля URL-закодировано и расшифровывается обратно', () => {
  const link = buildVlessLink({
    uuid: genUuid(), host: 'h.workers.dev', address: '1.1.1.1',
    port: 443, path: '/a', fingerprint: 'chrome',
  });
  assert.ok(link.includes(encodeURIComponent(PROFILE_NAME)), 'имя в URI');
  const p = parseVlessLink(link);
  assert.equal(p.name, PROFILE_NAME);
});

test('genPath — только разрешённые формы, без «warp»-маркеров', () => {
  const okShapes = [
    /^\/media\/[a-z0-9]{6,14}$/,
    /^\/api\/v3\/[a-z0-9]{6,14}$/,
    /^\/[a-z0-9]{6,14}\/[a-z0-9]{6,14}$/,
  ];
  for (let i = 0; i < N; i++) {
    const p = genPath();
    assert.ok(okShapes.some((re) => re.test(p)), `путь: ${p}`);
    assert.ok(!/warp|vless|xhttp/i.test(p), 'без общих сигнатур в пути');
  }
});

test('genScriptName/genSubdomain — токен, не слово (ни имени назначения, ни знака)', () => {
  for (let i = 0; i < N; i++) {
    const s = genScriptName();
    const d = genSubdomain();
    assert.match(s, /^w[0-9a-f]{8}$/);
    assert.match(d, /^a[0-9a-f]{10}$/);
    assert.ok(!/warp|vless/i.test(s + d));
  }
});

test('randHex — только hex и нужной длины', () => {
  for (let i = 0; i < N; i++) {
    const h = randHex(8);
    assert.equal(h.length, 8);
    assert.match(h, /^[0-9a-f]{8}$/);
  }
});

test('пулы большие и распределение не вырождается', () => {
  assert.ok(CF_IP_POOL.length >= 15, `CF_IP_POOL=${CF_IP_POOL.length}`);
  assert.ok(CF_PORTS.length >= 3);
  assert.ok(FINGERPRINTS.length >= 5);
  const ips = new Set(), ports = new Set(), fps = new Set(), paths = new Set();
  for (let i = 0; i < N; i++) {
    ips.add(pickIp()); ports.add(pickPort()); fps.add(pickFingerprint()); paths.add(genPath());
  }
  assert.ok(ips.size > 1, 'IP-пул выродился');
  assert.ok(ports.size > 1, 'порты выродились');
  assert.ok(fps.size > 1, 'фингерпринты выродились');
  assert.ok(paths.size > 10, 'пути выродились');
});

test('uuid уникален в серии', () => {
  const s = new Set();
  for (let i = 0; i < N; i++) s.add(genUuid());
  assert.equal(s.size, N);
});
