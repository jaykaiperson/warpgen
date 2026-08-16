// bootstrap.js — транспортный туннель для регистрационного API Cloudflare.
// Когда RU-линия SNI-режет TLS до api.cloudflareclient.com (WARP_NETWORK),
// регистрация идёт через временный AmneziaWG-туннель (идентичность из
// data/bootstrap.conf — это транспорт, НЕ сгенерированный пользовательский ключ).
// Правила: host-routes ТОЛЬКО под IP регистрационного API (default route не
// трогаем, эндпоинт туннеля не роутим — иначе петля); teardown в finally;
// мутекс — один туннель на запрос, параллельные встают в очередь.

import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BOOTSTRAP_CONF =
  process.env.WARP_BOOTSTRAP_CONF ?? path.join(__dirname, '..', 'data', 'bootstrap.conf');
const IFACE = process.env.WARP_BOOTSTRAP_IFACE ?? 'wgb';
const DAEMON = process.env.AWG_DAEMON ?? '/home/jaykai/.local/bin/amneziawg-go';
const AWG = process.env.AWG_BIN ?? '/home/jaykai/.local/bin/awg';
const SUDO = process.env.SUDO_BIN ?? '/usr/bin/sudo';
const SOCK_DIR = '/var/run/amneziawg';
const REG_HOST = 'api.cloudflareclient.com';
// Известные IP регистрационного API (текущие A-записи + классические 162.159.x),
// чтобы роутить через туннель независимо от того, что вернёт резолвер.
const API_FALLBACKS = [
  '162.159.192.5',
  '162.159.192.7',
  '162.159.193.5',
  '8.47.69.0',
  '8.6.112.0',
];

export class BootstrapError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'BootstrapError';
    this.code = 'WARP_BOOTSTRAP';
    this.cause = cause;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** sudo -n: `{ ok, stdout }` — критичные шаги проверяют ok, cleanup best-effort. */
function runSudo(args) {
  return execFileAsync(SUDO, ['-n', ...args], { timeout: 15_000, maxBuffer: 4_000_000 })
    .then((r) => ({ ok: true, stdout: r.stdout }))
    .catch(() => ({ ok: false, stdout: '' }));
}

function sudo(args) {
  return runSudo(args).then((r) => r.stdout);
}

function spawnDaemon() {
  const child = spawn(SUDO, ['-n', 'env', 'LOG_LEVEL=debug', DAEMON, '-f', IFACE], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // дренируем stderr/stdout, чтобы буфер пайпа не застопорил даемон
  child.stdout?.on('data', () => {});
  child.stderr?.on('data', () => {});
  child.on('error', () => {});
  return child;
}

async function waitHandshake() {
  for (let i = 0; i < 12; i++) {
    const out = await sudo([AWG, 'show', IFACE, 'latest-handshakes']);
    const hs = (out || '').split(/\s+/)[1];
    if (hs && hs !== '0') return true;
    await sleep(1000);
  }
  return false;
}

async function routeApiIp(ip) {
  if (!ip || !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return;
  await sudo(['ip', 'route', 'add', `${ip}/32`, 'dev', IFACE]);
}

async function up() {
  // cleanup от прошлого запуска (best-effort)
  await sudo(['pkill', '-f', `amneziawg-go -f ${IFACE}`]);
  await sudo(['ip', 'link', 'del', IFACE]);
  await sleep(300);
  await sudo(['rm', '-rf', SOCK_DIR]);
  await sudo(['mkdir', '-p', SOCK_DIR]);
  await sudo(['chown', `${process.getuid()}:${process.getgid()}`, SOCK_DIR]);

  const child = spawnDaemon();
  child.on('error', () => {});
  await sleep(1200);

  // setconf не принимает Address/DNS/MTU — стрипуем, как в E2E-харнессе
  const conf = fs.readFileSync(BOOTSTRAP_CONF, 'utf8');
  const stripped = conf
    .split('\n')
    .filter((l) => !/^\s*(Address|DNS|MTU)\s*=/.test(l))
    .join('\n');
  const tmpConf = `/tmp/wgb-${process.pid}.conf`;
  fs.writeFileSync(tmpConf, stripped);
  try {
    // awg setconf на успех ничего не печатает — проверяем exit code, не stdout
    const set = await runSudo([AWG, 'setconf', IFACE, tmpConf]);
    if (!set.ok) throw new BootstrapError('awg setconf не сработал');
  } finally {
    fs.unlinkSync(tmpConf);
  }

  const v4 = (conf.match(/^Address\s*=\s*([0-9.]+)/m) || [])[1];
  if (v4) await sudo(['ip', 'addr', 'add', `${v4}/32`, 'dev', IFACE]);
  await sudo(['ip', 'link', 'set', IFACE, 'up', 'mtu', '1280']);

  const ok = await waitHandshake();
  if (!ok) throw new BootstrapError('бутстрап-туннель не поднялся (handshake)');

  // роутим только API-IP; эндпоинт туннеля исключаем (иначе петля)
  const endpointIp = (conf.match(/^Endpoint\s*=\s*([0-9.]+):/) || [])[1];
  const ips = new Set(API_FALLBACKS);
  try {
    const recs = await dns.lookup(REG_HOST, { all: true, family: 4 });
    for (const r of recs) ips.add(r.address);
  } catch { /* остаёмся на fallbacks */ }
  for (const ip of ips) {
    if (ip === endpointIp) continue;
    await routeApiIp(ip);
  }
}

async function down() {
  await sudo(['ip', 'route', 'flush', 'dev', IFACE]);
  await sudo(['pkill', '-f', `amneziawg-go -f ${IFACE}`]);
  await sudo(['ip', 'link', 'del', IFACE]);
}

let lock = Promise.resolve();

/**
 * Поднять временный туннель, выполнить fn() с роутингом API через него,
 * гарантированно погасить туннель. Параллельные вызовы встают в очередь.
 */
export function withApiTunnel(fn) {
  const run = lock.then(async () => {
    try {
      await up();
      return await fn();
    } finally {
      // up() тоже внутри — если туннель частично поднят и up() упал, гасим
      await down().catch(() => {});
    }
  });
  lock = run.then(
    () => {},
    () => {},
  );
  return run;
}
