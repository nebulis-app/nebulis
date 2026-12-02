/**
 * The encrypted session of Seestar firmware 10. Sign-in is as before, but `verify_client` answers with a `key_envelope`: 48 random
 * bytes locked to the connection key's public half, with this socket's challenge in the lock. From then on both sides send
 * `rpc1:<base64>` lines in place of JSON, except for the `test_connection` keep-alive.
 *
 * Worked out from a recording of the Seestar 3.5.0 app talking to an S50 Pro on firmware 10.03 (2026-11-30). The envelope's
 * construction also matches the clean-room (CC0) seestar-spec notes on 9.75, where it only covered the Wi-Fi password fields.
 *
 *   - The 48 bytes: the first 16 are the session id and the HKDF salt, the other 32 the HKDF input.
 *   - HKDF-SHA256, info `seestar-rpc-v1/json/c2s` (to the scope) or `.../s2c`, 20 bytes: an AES-128 key and a 4-byte nonce prefix.
 *   - A line is: session id (16), sequence (8, big endian), nonce prefix (4), sequence again (8), ciphertext, GCM tag (16).
 *     The nonce is the prefix and the second sequence. Each direction counts from 1.
 *   - The tag also covers `seestar-field-v1`, a direction byte (0 to the scope, 1 from it), those 36 header bytes, and the four
 *     length-prefixed strings `json`, ``, ``, ``.
 */
import crypto from 'node:crypto';

export const SEALED_PREFIX = 'rpc1:';

const HEADER_BYTES = 36;
const TAG_BYTES = 16;
const SECRET_BYTES = 48;
const AAD_START = Buffer.from('seestar-field-v1');
const AAD_END = Buffer.from([0, 4, ...Buffer.from('json'), 0, 0, 0, 0, 0, 0]);
const TO_SCOPE = 0;
const FROM_SCOPE = 1;

export interface SessionEnvelope {
  version: unknown;
  wrap: unknown;
  msg_fmt: unknown;
  kdf: unknown;
  cipher: unknown;
  data: unknown;
}

export interface ScopeSession {
  /** One outgoing message as the line to write, without the line ending. */
  seal(text: string): string;
  /** The message in an incoming line, or null when it is not a genuine, newer message of this session. */
  open(line: string): string | null;
}

/** Only the one scheme seen on a real telescope: anything else is a firmware this version does not speak. */
export function isKnownEnvelope(envelope: SessionEnvelope): envelope is SessionEnvelope & { data: string } {
  return envelope.version === 1 && envelope.wrap === 'RSA-OAEP-SHA256' && envelope.msg_fmt === 'rpc1'
    && envelope.kdf === 'HKDF-SHA256' && envelope.cipher === 'AES-128-GCM' && typeof envelope.data === 'string';
}

/** Throws when the key cannot open the envelope. `challenge` is the one this socket signed. */
export function openSession(pem: string, challenge: string, data: string): ScopeSession {
  const secret = crypto.privateDecrypt(
    { key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256', oaepLabel: Buffer.from(`seestar-rpc-envelope-v1:${challenge}`) },
    Buffer.from(data, 'base64'),
  );
  if (secret.length !== SECRET_BYTES) throw new Error('The session secret has the wrong length.');
  const sessionId = secret.subarray(0, 16);
  const derive = (direction: 'c2s' | 's2c') => {
    const bytes = Buffer.from(crypto.hkdfSync('sha256', secret.subarray(16), sessionId, `seestar-rpc-v1/json/${direction}`, 20));
    return { key: bytes.subarray(0, 16), prefix: bytes.subarray(16) };
  };
  const out = derive('c2s');
  const back = derive('s2c');
  const aad = (direction: number, header: Buffer) => Buffer.concat([AAD_START, Buffer.from([direction]), header, AAD_END]);

  let sent = 0n;
  let accepted = 0n;
  return {
    seal(text) {
      const sequence = Buffer.alloc(8);
      sequence.writeBigUInt64BE(++sent);
      const header = Buffer.concat([sessionId, sequence, out.prefix, sequence]);
      const cipher = crypto.createCipheriv('aes-128-gcm', out.key, header.subarray(24));
      cipher.setAAD(aad(TO_SCOPE, header));
      const sealed = Buffer.concat([header, cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]);
      return `${SEALED_PREFIX}${sealed.toString('base64')}`;
    },
    open(line) {
      const bytes = Buffer.from(line.slice(SEALED_PREFIX.length), 'base64');
      if (bytes.length <= HEADER_BYTES + TAG_BYTES) return null;
      const header = bytes.subarray(0, HEADER_BYTES);
      const sequence = header.readBigUInt64BE(16);
      if (!header.subarray(0, 16).equals(sessionId) || !header.subarray(24, 28).equals(back.prefix)) return null;
      if (sequence !== header.readBigUInt64BE(28) || sequence <= accepted) return null;
      try {
        const decipher = crypto.createDecipheriv('aes-128-gcm', back.key, header.subarray(24));
        decipher.setAAD(aad(FROM_SCOPE, header));
        decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
        const text = Buffer.concat([decipher.update(bytes.subarray(HEADER_BYTES, -TAG_BYTES)), decipher.final()]).toString('utf8');
        accepted = sequence;
        return text;
      } catch {
        return null;
      }
    },
  };
}
