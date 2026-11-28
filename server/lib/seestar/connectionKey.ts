/**
 * The Seestar connection key this server uses on port 4700.
 *
 * The user supplies it by importing the official Seestar app file (see `apkKey.ts`). It is stored sealed with the server's data key,
 * like the SMB passwords, never as plain PEM, and no route ever returns it: the status only carries a short fingerprint so the
 * user can tell which key is in use.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../paths.js';
import { decrypt, encrypt } from '../crypto/secretBox.js';
import { fingerprintOf, isRsaPrivateKey } from './rsaPem.js';

export interface ConnectionKeyStatus {
  present: boolean;
  /** First 12 hex characters of the SHA-256 of the public key. Identifies the key without exposing it. */
  fingerprint: string | null;
  savedAt: string | null;
}

function keyFile(): string {
  return path.join(DATA_DIR, 'seestar', 'connection-key.sealed');
}

const listeners = new Set<() => void>();

/** Called after the key is saved or removed, so open telescope links drop and sign in again with the new one. */
export function onConnectionKeyChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export { fingerprintOf };

export function saveConnectionKey(pem: string): ConnectionKeyStatus {
  if (!isRsaPrivateKey(pem)) throw new Error('That is not an RSA private key.');
  const file = keyFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, encrypt(pem), { mode: 0o600 });
  fs.renameSync(temp, file);
  for (const listener of listeners) listener();
  return connectionKeyStatus();
}

export function deleteConnectionKey(): void {
  fs.rmSync(keyFile(), { force: true });
  for (const listener of listeners) listener();
}

/** The key as PEM, or null when none is imported or the stored copy can no longer be opened (data key replaced). */
export function loadConnectionKey(): string | null {
  try {
    const pem = decrypt(fs.readFileSync(keyFile(), 'utf8').trim());
    return isRsaPrivateKey(pem) ? pem : null;
  } catch {
    return null;
  }
}

export function connectionKeyStatus(): ConnectionKeyStatus {
  const pem = loadConnectionKey();
  if (!pem) return { present: false, fingerprint: null, savedAt: null };
  return { present: true, fingerprint: fingerprintOf(pem), savedAt: fs.statSync(keyFile()).mtime.toISOString() };
}

/** RSA PKCS#1 v1.5 over SHA-1, base64: what the firmware's `verify_client` checks. */
export function signChallenge(pem: string, challenge: string): string {
  return crypto
    .sign('sha1', Buffer.from(challenge, 'utf8'), { key: pem, padding: crypto.constants.RSA_PKCS1_PADDING })
    .toString('base64');
}
