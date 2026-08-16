#!/usr/bin/env node
// CLI smoke test: fresh key -> live WARP registration -> validated config.
// Run from vpn-gen/:  node scripts/register-test.mjs [ipv4|ipv6]
import { generateWarpKeypair } from '../backend/src/crypto.js';
import { registerWarpClient } from '../backend/src/warp.js';
import { resolveParams } from '../backend/src/randomize.js';
import { buildAmneziaConf } from '../backend/src/config.js';

const family = process.argv[2] === 'ipv6' ? 'ipv6' : 'ipv4';

const keypair = generateWarpKeypair();
console.log(`pubkey  ${keypair.publicKey}`);
console.log(`family  ${family}`);
console.log(`POST    https://api.cloudflareclient.com/v0a2158/reg (TLS 1.2)`);

try {
  const reg = await registerWarpClient(keypair.publicKey);
  const params = resolveParams({ preset: 'auto', family, junk: true });
  const conf = buildAmneziaConf({
    ...params,
    privateKey: keypair.privateKey,
    addressV4: reg.addressV4,
    addressV6: reg.addressV6,
    peerPublicKey: reg.peerPublicKey,
  });
  console.log(`OK      v4=${reg.addressV4}  v6=${reg.addressV6 || '(none)'}  peer=${reg.peerPublicKey}`);
  console.log('--- config ---');
  console.log(conf);
} catch (err) {
  console.error(`FAIL    code=${err.code} status=${err.status || 0} msg=${err.message}`);
  process.exit(1);
}
