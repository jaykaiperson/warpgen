// vless-worker.test.js — чистые функции воркера (parseUuidBytes / parseVlessHeader).
// Воркер импортирует 'cloudflare:sockets', которого нет в node, поэтому файл
// импортируется с вырезанным импортом и default-объектом (fetch) через временный файл.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const src = (() => {
  const raw = readFileSync(new URL('../vless-worker.js', import.meta.url), 'utf8');
  // вырезаем импорт cloudflare:sockets (его нет в node) и default-export
  // (fetch с connect) — он последний блок файла, режем по индексу.
  const noImport = raw.replace(/^import \{ connect \} from 'cloudflare:sockets';\n?/m, '');
  const i = noImport.indexOf('export default {');
  return i === -1 ? noImport : noImport.slice(0, i);
})();
const dir = mkdtempSync(path.join(tmpdir(), 'vw-'));
const file = path.join(dir, 'vless-worker.mjs');
writeFileSync(file, src);
const worker = await import(pathToFileURL(file).toString());
test.after(() => rmSync(dir, { recursive: true, force: true }));

const { parseUuidBytes, parseVlessHeader } = worker;
const UUID = '01234567-89ab-cdef-0123-456789abcdef';
const UUID_BYTES = parseUuidBytes(UUID);

// кусочно собираем VLESS-заголовок
function vlessHeader({ version = 0, id = UUID_BYTES, command = 1, port = 443, atype = 1, addr }) {
  const addrBytes = atype === 1
    ? addr
    : atype === 3
      ? addr
      : (() => {
          const s = new TextEncoder().encode(addr);
          const out = new Uint8Array(s.length + 1);
          out[0] = s.length;
          out.set(s, 1);
          return out;
        })();
  return Uint8Array.from([
    version,
    ...id,
    0, // addon length
    command,
    (port >> 8) & 0xff, port & 0xff,
    atype,
    ...addrBytes,
  ]);
}

test('acceptsPath: Xray добавляет завершающий / — принимаем и /p, и /p/', () => {
  assert.equal(worker.acceptsPath('/media/abc123', '/media/abc123'), true);
  assert.equal(worker.acceptsPath('/media/abc123/', '/media/abc123'), true);
  assert.equal(worker.acceptsPath('/media/abc1234', '/media/abc123'), false);
  assert.equal(worker.acceptsPath('/other', '/media/abc123'), false);
  assert.equal(worker.acceptsPath('/anything', ''), true); // PATH пуст — любой путь
});

test('parseUuidBytes — 16 байт из hex', () => {
  assert.equal(UUID_BYTES.length, 16);
  assert.deepEqual(UUID_BYTES, Uint8Array.from([
    0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef,
    0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef,
  ]));
});

test('IPv4-заголовок парсится, хвост — data', () => {
  const h = vlessHeader({ atype: 1, addr: [93, 184, 216, 34] });
  const withData = Uint8Array.from([...h, 0xde, 0xad]);
  const r = parseVlessHeader(withData, UUID_BYTES);
  assert.equal(r.ok, true);
  assert.equal(r.hostname, '93.184.216.34');
  assert.equal(r.port, 443);
  assert.equal(r.version, 0);
  assert.equal(r.headerLen, h.length);
  assert.deepEqual([...r.data], [0xde, 0xad]);
});

test('домен (atype 2) парсится с длиной', () => {
  const h = vlessHeader({ atype: 2, addr: 'example.com' });
  const r = parseVlessHeader(h, UUID_BYTES);
  assert.equal(r.ok, true);
  assert.equal(r.hostname, 'example.com');
  assert.equal(r.port, 443);
});

test('IPv6 (atype 3) парсится', () => {
  const v6 = Uint8Array.from([
    0x20, 0x01, 0x0d, 0xb8, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01,
  ]);
  const h = vlessHeader({ atype: 3, addr: v6 });
  const r = parseVlessHeader(h, UUID_BYTES);
  assert.equal(r.ok, true);
  assert.equal(r.hostname, '2001:db8:0:0:0:0:0:1');
});

test('частичный заголовок -> need: n', () => {
  const full = vlessHeader({ atype: 2, addr: 'example.com' });
  for (let cut = 1; cut < full.length; cut++) {
    const r = parseVlessHeader(full.subarray(0, cut), UUID_BYTES);
    assert.equal(r.ok, false);
    assert.equal(r.error, undefined, `cut=${cut} ещё не конец`);
    assert.ok(r.need > 0, `need=${r.need}`);
  }
});

test('чужой UUID -> error', () => {
  const h = vlessHeader({ atype: 1, addr: [1, 1, 1, 1], id: parseUuidBytes('ffffffff-ffff-ffff-ffff-ffffffffffff') });
  const r = parseVlessHeader(h, UUID_BYTES);
  assert.equal(r.ok, false);
  assert.match(r.error, /UUID/);
});

test('команда не 1 (напр. UDP) -> error unsupported', () => {
  const h = vlessHeader({ command: 2, atype: 1, addr: [1, 1, 1, 1] });
  const r = parseVlessHeader(h, UUID_BYTES);
  assert.equal(r.ok, false);
  assert.match(r.error, /unsupported/);
});

test('пустой домен -> error empty hostname', () => {
  const h = vlessHeader({ atype: 2, addr: '' });
  const r = parseVlessHeader(h, UUID_BYTES);
  assert.equal(r.ok, false);
  assert.match(r.error, /empty/);
});

test('битый atype -> error', () => {
  const h = vlessHeader({ atype: 9, addr: 'x' }); // atype 9 не входит ни в v4/v6/домен
  const r = parseVlessHeader(h, UUID_BYTES);
  assert.equal(r.ok, false);
  assert.match(r.error, /address type/);
});
