// config.invariants.test.js — the config shape is the most likely "won't connect"
// source (mesh S/H copied into WARP by mistake, wrong order, stray Reserved).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAmneziaConf, buildPlainConf, buildClashYaml, buildAmneziaJson, WARP_NAME, WARP_PUBLIC_KEY } from '../src/config.js';
import { parseConf } from './helpers.js';

const BASE = {
  privateKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  addressV4: '172.16.0.2',
  addressV6: '2606:4700:d0::a29f:c001',
  dns: ['1.1.1.1', '8.8.8.8'],
  mtu: 1280,
  peerPublicKey: WARP_PUBLIC_KEY,
  endpoint: '162.159.192.1:2408',
  keepalive: 25,
};

test('amneziawg: exact field order', () => {
  const conf = buildAmneziaConf({
    ...BASE,
    junk: { jc: 5, jmin: 60, jmax: 300 },
  });
  const iface = parseConf(conf).Interface;
  const keys = Object.keys(iface);
  assert.deepEqual(keys, [
    'PrivateKey', 'Address', 'DNS', 'MTU', 'Jc', 'Jmin', 'Jmax',
    'S1', 'S2', 'S3', 'S4', 'H1', 'H2', 'H3', 'H4',
  ]);
  assert.deepEqual(Object.keys(parseConf(conf).Peer), [
    'PublicKey', 'AllowedIPs', 'Endpoint', 'PersistentKeepalive',
  ]);
});

test('amneziawg: S must be 0 and H must be 1..4 (WARP = stock WG, not mesh)', () => {
  const conf = buildAmneziaConf({ ...BASE, junk: { jc: 5, jmin: 60, jmax: 300 } });
  const iface = parseConf(conf).Interface;
  assert.equal(iface.S1, '0');
  assert.equal(iface.S2, '0');
  assert.equal(iface.S3, '0');
  assert.equal(iface.S4, '0');
  assert.equal(iface.H1, '1');
  assert.equal(iface.H2, '2');
  assert.equal(iface.H3, '3');
  assert.equal(iface.H4, '4');
});

test('Amnezia .conf никогда не содержит Reserved, даже если reserved задан', () => {
  for (let i = 0; i < 10; i++) {
    const conf = buildAmneziaConf({
      ...BASE,
      reserved: [98, 240, 210],
      junk: { jc: 5, jmin: 60, jmax: 300 },
    });
    assert.ok(!conf.includes('Reserved'));
    assert.ok(!conf.includes('reserved'));
  }
});

test('peer identity is Cloudflare WARP server key and routes everything', () => {
  const conf = buildAmneziaConf({ ...BASE, junk: null });
  const peer = parseConf(conf).Peer;
  assert.equal(peer.PublicKey, WARP_PUBLIC_KEY);
  assert.equal(peer.AllowedIPs, '0.0.0.0/0, ::/0');
});

test('junk=null -> no J/S/H lines', () => {
  const conf = buildAmneziaConf({ ...BASE, junk: null });
  assert.ok(!/Jc|Jmin|Jmax|S1|H1/.test(conf));
});

test('junk + i1 -> I1=<b 0x…> на последней позиции junk-блока', () => {
  const conf = buildAmneziaConf({
    ...BASE,
    junk: { jc: 5, jmin: 60, jmax: 300 },
    i1: 'c2000000011419fa',
  });
  const iface = parseConf(conf).Interface;
  assert.equal(iface.I1, '<b 0xc2000000011419fa>');
  assert.deepEqual(Object.keys(iface), [
    'PrivateKey', 'Address', 'DNS', 'MTU', 'Jc', 'Jmin', 'Jmax',
    'S1', 'S2', 'S3', 'S4', 'H1', 'H2', 'H3', 'H4', 'I1',
  ]);
});

test('junk=null -> I1 не появляется, даже если i1 задан', () => {
  const conf = buildAmneziaConf({ ...BASE, junk: null, i1: 'c2000000011419fa' });
  assert.ok(!conf.includes('I1'));
});

test('plain config has no junk fields', () => {
  const conf = buildPlainConf(BASE);
  assert.ok(!/Jc|Jmin|Jmax|S1|S2|S3|S4|H1|H2|H3|H4/.test(conf));
  assert.deepEqual(Object.keys(parseConf(conf).Interface), ['PrivateKey', 'Address', 'DNS', 'MTU']);
});

test('address includes both families', () => {
  const conf = buildAmneziaConf({ ...BASE, junk: null });
  assert.equal(parseConf(conf).Interface.Address, '172.16.0.2/32, 2606:4700:d0::a29f:c001/128');
});

test('ipv6 endpoint is bracketed', () => {
  const conf = buildAmneziaConf({ ...BASE, endpoint: '[2606:4700:d0::a29f:c001]:2408', junk: null });
  assert.equal(parseConf(conf).Peer.Endpoint, '[2606:4700:d0::a29f:c001]:2408');
});

test('no addressV6 -> v4 only', () => {
  const conf = buildAmneziaConf({ ...BASE, addressV6: null, junk: null });
  assert.equal(parseConf(conf).Interface.Address, '172.16.0.2/32');
});

test('clash: reserved bytes на проводе, junk-опции и обе семьи адресов', () => {
  const yaml = buildClashYaml({
    ...BASE,
    reserved: [98, 240, 210],
    junk: { jc: 5, jmin: 60, jmax: 300 },
  });
  assert.ok(yaml.includes('- name: fortochka'));
  assert.ok(yaml.includes('  type: wireguard'));
  assert.ok(yaml.includes('  server: 162.159.192.1'));
  assert.ok(yaml.includes('  port: 2408'));
  assert.ok(yaml.includes('  ip: 172.16.0.2'));
  assert.ok(yaml.includes('  ipv6: 2606:4700:d0::a29f:c001'));
  assert.ok(yaml.includes('  reserved: [98, 240, 210]'));
  assert.ok(yaml.includes('  amnezia-wg-option:'));
  assert.ok(yaml.includes('    jc: 5'));
  assert.ok(yaml.includes('    h4: 4'));
});

test('clash: reserved absent -> [0, 0, 0]', () => {
  assert.ok(buildClashYaml(BASE).includes('reserved: [0, 0, 0]'));
});

test('amnezia json: несёт имя форточка и зеркалит extractWireGuardConfig', () => {
  const rawConfig = buildAmneziaConf({
    ...BASE,
    junk: { jc: 5, jmin: 60, jmax: 300 },
    i1: 'c2000000011419fa',
  });
  const json = JSON.parse(buildAmneziaJson({ ...BASE, junk: { jc: 5, jmin: 60, jmax: 300 }, i1: 'c2000000011419fa' }, rawConfig));
  assert.equal(json.description, WARP_NAME);
  assert.equal(json.defaultContainer, 'amnezia-awg');
  assert.equal(json.hostName, '162.159.192.1');
  assert.equal(json.dns1, '1.1.1.1');
  assert.equal(json.dns2, '8.8.8.8');
  assert.equal(json.containers.length, 1);
  const c = json.containers[0];
  assert.equal(c.container, 'amnezia-awg');
  const awg = c['amnezia-awg'];
  assert.equal(awg.isThirdPartyConfig, true);
  assert.equal(awg.port, '2408');
  assert.equal(awg.transport_proto, 'udp');
  const lc = JSON.parse(awg.last_config);
  assert.equal(lc.config, rawConfig);
  assert.equal(lc.hostName, '162.159.192.1');
  assert.equal(lc.port, 2408);
  assert.equal(lc.client_priv_key, BASE.privateKey);
  assert.equal(lc.client_ip, '172.16.0.2/32, 2606:4700:d0::a29f:c001/128');
  assert.equal(lc.server_pub_key, WARP_PUBLIC_KEY);
  assert.equal(lc.mtu, '1280');
  assert.equal(lc.persistent_keep_alive, '25');
  assert.deepEqual(lc.allowed_ips, ['0.0.0.0/0', '::/0']);
  // awg-ключи строками, I1 как в .conf
  assert.equal(lc.Jc, '5');
  assert.equal(lc.Jmin, '60');
  assert.equal(lc.Jmax, '300');
  assert.equal(lc.S1, '0');
  assert.equal(lc.H4, '4');
  assert.equal(lc.I1, '<b 0xc2000000011419fa>');
});

test('amnezia json: без junk -> нет J/S/H/I1, без keepalive -> нет persistent_keep_alive', () => {
  const rawConfig = buildAmneziaConf({ ...BASE, junk: null });
  const json = JSON.parse(buildAmneziaJson({ ...BASE, junk: null, keepalive: 0, i1: null }, rawConfig));
  const lc = JSON.parse(json.containers[0]['amnezia-awg'].last_config);
  assert.ok(!('Jc' in lc));
  assert.ok(!('H1' in lc));
  assert.ok(!('I1' in lc));
  assert.ok(!('persistent_keep_alive' in lc));
  assert.equal(lc.client_ip, '172.16.0.2/32, 2606:4700:d0::a29f:c001/128');
});
