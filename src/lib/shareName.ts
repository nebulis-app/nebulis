/**
 * Client-side share-name check, so a bad value is caught as it's typed instead
 * of after a save round-trip.
 *
 * The server is still authoritative: parseShareName in
 * server/lib/smb.shared.ts runs on every write and rejects the same inputs.
 * This is the same hand-synced arrangement as TELESCOPE_KINDS and
 * ConnectionType, which also cannot share a source without a monorepo. Keep
 * the rules here, and the English wording (`lib.share` in common.json), in step
 * with that function.
 *
 * Returns null when the value is acceptable, or the reason it is not.
 */
import { libText } from './libText';

export function shareNameError(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null; // Emptiness is handled by the caller's own required check.

  const splitAdvice = (rest: string): string => {
    const [host, ...segments] = rest.replace(/\\/g, '/').split('/').filter(Boolean);
    const share = segments.join('/');
    return host && share
      ? ` ${libText('share.split', { host, share })}`
      : '';
  };

  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(trimmed);
  if (scheme) {
    return libText('share.url', { scheme: scheme[1] })
      + splitAdvice(trimmed.slice(scheme[0].length));
  }
  if (/^[\\/]{2}/.test(trimmed)) {
    return libText('share.unc')
      + splitAdvice(trimmed.replace(/^[\\/]+/, ''));
  }

  const segments = trimmed.replace(/\\/g, '/').split('/').filter(Boolean);
  if (segments.length === 0) return libText('share.required');
  const subpath = segments.slice(1).join('/');
  if (subpath) {
    // Mirrors sanitizePath + validatePathNoTraversal on the server. The
    // control-character range is the point of the check, not an oversight: it
    // has to match the server's character class exactly.
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f\x7f`$\\";|&\r\n]/.test(subpath)) {
      return libText('share.characters', { path: subpath });
    }
    if (subpath.split('/').includes('..')) return libText('share.traversal');
  }
  return null;
}
