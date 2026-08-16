// cps.test.js — I1 (QUIC Initial) camouflage packet sanity.
//
// 2026-08-16 empirical finding (RU home line AS42610 / 5.228.80.80, VPN off):
// the RU DPI content-checks the I1 blob — single-byte flips of the DCID or of
// ~payload offset 1000 fail, whole-blob randomization fails even keeping the
// DCID. The ONLY known-good input is the exact ImMALWARE blob below, so
// generateI1Hex() returns it verbatim (deterministic, not random).
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateI1Hex, WORKING_I1 } from '../src/cps.js';

test('generateI1Hex: возвращает известный-рабочий блоб ImMALWARE (1252 B)', () => {
  const hex = generateI1Hex();
  assert.equal(hex, WORKING_I1, 'deterministic — шлём тот же блоб, что доказан в E2E');
  assert.ok(/^[0-9a-f]+$/.test(hex), 'hex only');
  assert.ok(hex.length % 2 === 0, 'even length');

  const bytes = Buffer.from(hex, 'hex');
  assert.equal(bytes.length, 1252, '1252 bytes (как в доказанном E2E-конфиге)');
  assert.equal(bytes[0] & 0xc0, 0xc0, 'long header bit set');
  assert.equal(bytes.readUInt32BE(1), 1, 'QUIC version 1');

  // DCID (bytes 6..25, len=20 по байту 5) — DPI его проверяет, не нулевой.
  assert.equal(bytes[5], 20, 'DCID length 20');
  const dcid = bytes.subarray(6, 26);
  assert.ok(!dcid.every((b) => b === 0), 'DCID не нулевой');
});
