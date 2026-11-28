/**
 * Finds the Seestar connection key inside the official Seestar Android app file.
 *
 * Seestar firmware 7.18 and later only takes commands on port 4700 from a client that signs a challenge with ZWO's RSA key. ZWO
 * does not publish the key. It ships inside the Android app's native library (`libopenssllib.so`) as a PEM block, so the user gives
 * this server their own copy of the app and the key is read out of it here. Nothing of ZWO's is bundled with Nebulis.
 *
 * Accepts an .apk, or an .xapk (a zip of APKs, where the native libraries sit in a per-architecture split).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openZip, ZipError, type ZipArchive, type ZipEntry } from './zipRead.js';
import { fingerprintOf, isRsaPrivateKey } from './rsaPem.js';

/** The native library is a few megabytes. A bigger one is not what we are looking for. */
const MAX_LIBRARY_BYTES = 64 * 1024 * 1024;
/** One APK inside an XAPK, unpacked to a temporary file one at a time. */
const MAX_NESTED_APK_BYTES = 3 * 1024 * 1024 * 1024;
const MAX_NESTED_APKS = 12;

const LIBRARY_NAME = /(^|\/)lib\/[^/]+\/libopenssllib\.so$/;
const BEGIN = Buffer.from('-----BEGIN PRIVATE KEY-----');
const END = Buffer.from('-----END PRIVATE KEY-----');
const BASE64_BODY = /[A-Za-z0-9+/=]/g;

export type ApkKeyErrorCode = 'NOT_AN_APK' | 'NO_KEY_FOUND' | 'AMBIGUOUS_KEY';

export class ApkKeyError extends Error {
  constructor(public readonly code: ApkKeyErrorCode, message: string) {
    super(message);
    this.name = 'ApkKeyError';
  }
}

/** Every complete PEM private key in a binary, rewrapped to 64 columns and checked to parse as an RSA key. */
export function pemKeysInBinary(data: Buffer): string[] {
  const found = new Set<string>();
  let from = 0;
  for (;;) {
    const begin = data.indexOf(BEGIN, from);
    if (begin < 0) break;
    const bodyStart = begin + BEGIN.length;
    const end = data.indexOf(END, bodyStart);
    if (end < 0) break;
    from = end + END.length;

    const body = (data.toString('latin1', bodyStart, end).match(BASE64_BODY) ?? []).join('');
    if (body.length < 100) continue;
    const pem = `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END PRIVATE KEY-----\n`;
    if (isRsaPrivateKey(pem)) found.add(pem);
  }
  return [...found];
}

export { isRsaPrivateKey };

async function keysInArchive(zip: ZipArchive, tempDir: string, depth: number, found: Set<string>): Promise<void> {
  for (const entry of zip.entries.filter(e => LIBRARY_NAME.test(e.name))) {
    for (const pem of pemKeysInBinary(await zip.read(entry, MAX_LIBRARY_BYTES))) found.add(pem);
  }
  if (depth > 0) return;

  const nested: ZipEntry[] = zip.entries.filter(e => e.name.toLowerCase().endsWith('.apk')).slice(0, MAX_NESTED_APKS);
  for (const [i, entry] of nested.entries()) {
    const dest = path.join(tempDir, `nested-${i}.apk`);
    await zip.extractTo(entry, dest, MAX_NESTED_APK_BYTES);
    try {
      const inner = await openZip(dest);
      try {
        await keysInArchive(inner, tempDir, depth + 1, found);
      } finally {
        await inner.close();
      }
    } catch (err) {
      // A split that is not a readable zip cannot hold the library. The others may.
      if (!(err instanceof ZipError)) throw err;
    } finally {
      await fs.promises.rm(dest, { force: true });
    }
  }
}

/**
 * Reads the connection key out of an APK or XAPK on disk. When the file carries more than one private key, the first would be a guess:
 * the importer refuses rather than installing the wrong one, unless `preferFingerprint` names the key to take.
 */
export async function extractConnectionKey(apkPath: string, options: { preferFingerprint?: string } = {}): Promise<string> {
  let zip: ZipArchive;
  try {
    zip = await openZip(apkPath);
  } catch (err) {
    if (err instanceof ZipError) throw new ApkKeyError('NOT_AN_APK', 'That file is not a Seestar app file. Choose the .apk or .xapk you downloaded.');
    throw err;
  }
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nebulis_apk_'));
  try {
    const found = new Set<string>();
    try {
      await keysInArchive(zip, tempDir, 0, found);
    } catch (err) {
      if (err instanceof ZipError) throw new ApkKeyError('NOT_AN_APK', 'That file is not a Seestar app file. Choose the .apk or .xapk you downloaded.');
      throw err;
    }
    const keys = [...found].sort();
    if (keys.length === 0) {
      throw new ApkKeyError(
        'NO_KEY_FOUND',
        'No connection key was found in that file. Use the official Seestar app file from ZWO, not a copy from another site.',
      );
    }
    if (keys.length === 1) return keys[0];
    const preferred = options.preferFingerprint?.trim().toLowerCase();
    if (preferred) {
      const chosen = keys.find(k => fingerprintOf(k).toLowerCase() === preferred);
      if (chosen) return chosen;
    }
    throw new ApkKeyError(
      'AMBIGUOUS_KEY',
      `That file contains ${keys.length} private keys (${keys.map(k => fingerprintOf(k)).join(', ')}). Use the official Seestar app file, which contains one, or set NEBULIS_SEESTAR_KEY_SHA256 to the fingerprint to use.`,
    );
  } finally {
    await zip.close();
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
}
