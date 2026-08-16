// device.js — realistic random registration fields (anti-signature:
// a fixed "PC/en_US" in every reg body would be a fingerprint).

import { randomBytes, randomUUID } from 'node:crypto';
import { pick, randInt } from './rng.js';

const MODELS = [
  'PC', 'Android', 'iPhone', 'iPad', 'MacBook', 'MacBook Pro',
  'Pixel 8', 'Pixel 7', 'Galaxy S23', 'SM-S911B', 'Redmi Note 12', 'POCO X5',
];
const LOCALES = [
  'en_US', 'ru_RU', 'en_GB', 'de_DE', 'fr_FR', 'es_ES',
  'pt_BR', 'it_IT', 'pl_PL', 'tr_TR', 'uk_UA', 'nl_NL',
];

const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

const randomSerial = (len = 16) => {
  let s = '';
  for (let i = 0; i < len; i++) s += ALNUM[randInt(0, ALNUM.length - 1)];
  return s;
};

const randomId = (len = 24) => randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len);

// `tos` = ISO8601 roughly 24h ago (a realistic "accepted terms" timestamp).
const randomTos = () =>
  new Date(Date.now() - randInt(0, 2 * 24 * 3600 * 1000)).toISOString();

/**
 * Random realistic device fields for a WARP registration body.
 * @returns {{ model:string, locale:string, serial_number:string,
 *   install_id:string, fcm_token:string, tos:string }}
 */
export function randomDevice() {
  return {
    model: pick(MODELS),
    locale: pick(LOCALES),
    serial_number: randomSerial(),
    install_id: randomUUID(),
    fcm_token: randomId(),
    tos: randomTos(),
  };
}
