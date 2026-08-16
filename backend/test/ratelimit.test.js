// ratelimit.test.js — sliding window, per-IP + global.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimit } from '../src/ratelimit.js';

test('per-ip limit', () => {
  const rl = createRateLimit({ perIp: 2, global: 100, windowMs: 60_000 });
  assert.equal(rl.check('1.2.3.4').allowed, true);
  assert.equal(rl.check('1.2.3.4').allowed, true);
  assert.equal(rl.check('1.2.3.4').allowed, false);
  assert.equal(rl.check('1.2.3.4').reason, 'ip');
  assert.equal(rl.check('5.6.7.8').allowed, true); // другой IP не задет
});

test('global cap', () => {
  const rl = createRateLimit({ perIp: 100, global: 3, windowMs: 60_000 });
  assert.equal(rl.check('a').allowed, true);
  assert.equal(rl.check('b').allowed, true);
  assert.equal(rl.check('c').allowed, true);
  assert.equal(rl.check('d').allowed, false);
  assert.equal(rl.check('d').reason, 'global');
  assert.equal(rl.check('a').allowed, false);
});

test('window slides after expiry', () => {
  const rl = createRateLimit({ perIp: 1, global: 100, windowMs: 40 });
  assert.equal(rl.check('x').allowed, true);
  assert.equal(rl.check('x').allowed, false);
  return new Promise((res) =>
    setTimeout(() => {
      assert.equal(rl.check('x').allowed, true);
      res();
    }, 60)
  );
});
