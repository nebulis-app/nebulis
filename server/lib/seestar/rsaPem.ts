import crypto from 'node:crypto';

// The two PEM checks the key reader (apkKey.ts) and the key store (connectionKey.ts) both need.
// They live here, importing only node:crypto, so those two modules do not import each other.

export function isRsaPrivateKey(pem: string): boolean {
  try {
    return crypto.createPrivateKey(pem).asymmetricKeyType === 'rsa';
  } catch {
    return false;
  }
}

/** The first 12 hex of sha256 over the key's public half: shown instead of the key, never the key itself. */
export function fingerprintOf(pem: string): string {
  const publicDer = crypto.createPublicKey(crypto.createPrivateKey(pem)).export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha256').update(publicDer).digest('hex').slice(0, 12);
}
