// crypto.js — X25519 keypair for WARP registration.
// Node 22 native, no deps (tweetnacl not needed).
// The raw 32-byte key is the last 32 bytes of SPKI/PKCS8 DER.

import { generateKeyPairSync } from 'node:crypto';

/**
 * Generate a fresh X25519 keypair, raw keys as standard base64.
 * A fresh keypair per registration is mandatory: WARP returns 401 on key reuse.
 * @returns {{ publicKey: string, privateKey: string }}
 */
export function generateWarpKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64'),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32).toString('base64'),
  };
}
