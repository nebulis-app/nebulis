import path from 'node:path';

/**
 * Turns the tail of a `/stellarium/cdn/<host>/<tail>` URL into a path that is safe to join under a
 * per-host cache or mirror folder, or null when it is not.
 *
 * The tail is attacker controlled and the route sits outside `/api`, so nothing else checks it.
 * `path.join` collapses `..` before `sendFile` or `writeFile` sees the result, which is how
 * `%2e%2e/%2e%2e/nebulis.db` once read the database. Every rule here is a refusal: a dot segment,
 * an absolute path, a backslash, a NUL or any control character gives null. Callers must still
 * serve through `resolveUnder` so a path that slips past the segment check cannot leave the folder.
 */
export function safeCdnRelPath(rawTail: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawTail.split('?')[0]);
  } catch {
    return null;
  }
  if (decoded === '' || decoded.startsWith('/')) return null;
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  if (/[\\\u0000-\u001f\u007f]/.test(decoded)) return null;
  const segments = decoded.split('/');
  if (segments.some(s => s === '' || s === '.' || s === '..')) return null;
  return segments.join('/');
}

/** `rel` joined under `base`, or null when the result is not strictly inside `base`. */
export function resolveUnder(base: string, rel: string): string | null {
  const root = path.resolve(base);
  const full = path.resolve(root, rel);
  return full.startsWith(root + path.sep) ? full : null;
}
