/**
 * What a plugin key may call. A plugin key carries no user and no role: each request is matched against the routes its
 * scopes list here, and anything not listed is refused (403 PLUGIN_SCOPE) before any route runs. No scope reaches users,
 * keys, plugins, storage, backups or server settings, and none writes: every route listed is a read, and a plugin key
 * never passes `requireAdmin`. Writing (a plugin's own notes, kept apart from the user's) comes in a later phase.
 *
 * Before listing a route here, read what it answers with. Anything that names a place is left out for a key without
 * `location:read` (see redact.ts).
 *
 * Paths are relative to the API root (`/api/v1`), as `req.path` is in the v1 router.
 */

export const PLUGIN_SCOPES = [
  'library:read',
  'files:read',
  'location:read',
  'planner:read',
  'forecast:read',
  'equipment:read',
] as const;
export type PluginScope = (typeof PLUGIN_SCOPES)[number];

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** A rule may name scopes the key must hold as well as the one it is listed under. */
type Rule = readonly [Method, RegExp, (readonly PluginScope[])?];

const SEG = '[^/]+';
const r = (method: Method, path: string, alsoNeeds?: readonly PluginScope[]): Rule =>
  [method, new RegExp(`^${path}/?$`), alsoNeeds];

/**
 * Locations (observing sites, the home location, where a night was imaged) are only in `location:read`: the other read
 * scopes list routes whose answers carry no coordinates and no site name.
 */
export const SCOPE_RULES: Readonly<Record<PluginScope, readonly Rule[]>> = {
  'library:read': [
    r('GET', '/library/objects'),
    r('GET', `/library/objects/${SEG}`),
    r('GET', `/library/objects/${SEG}/sessions`),
    r('GET', `/library/objects/${SEG}/thumbnail`),
    r('GET', `/library/objects/${SEG}/integration`),
    r('GET', `/library/objects/${SEG}/integration/filters`),
    r('GET', `/library/objects/${SEG}/processed-images`),
    r('GET', `/library/objects/${SEG}/sessions/${SEG}/frame-analysis`),
    r('GET', '/library/integration/progress'),
    r('GET', '/notes'),
    r('GET', `/notes/object/${SEG}`),
    r('GET', `/notes/object/${SEG}/${SEG}`),
    r('GET', `/object-notes/${SEG}`),
  ],
  'files:read': [
    // A file's own bytes can say where it was taken (FITS SITELAT/SITELONG, EXIF GPS). Needs `location:read` too.
    r('GET', '/library/file', ['location:read']),
    r('GET', `/library/processed-images/${SEG}`, ['location:read']),
  ],
  'location:read': [
    r('GET', '/sites'),
    r('GET', `/sites/${SEG}`),
    r('GET', '/observations/locations'),
  ],
  'planner:read': [
    r('GET', '/planned-sessions'),
    r('GET', '/planned-sessions/nights'),
    r('GET', '/wishlist'),
  ],
  'forecast:read': [
    // Answers only for a grid cell Nebulis has weather for, so a key could scan coordinates until one answers and find
    // the observing site to about 1 km. Needs `location:read` too.
    r('GET', '/forecast/recorded', ['location:read']),
  ],
  'equipment:read': [
    r('GET', '/gear'),
    r('GET', `/gear/${SEG}`),
    r('GET', '/gear/kits'),
  ],
};

/** Every plugin key may read who it is. */
const SELF = r('GET', '/plugins/me');

export function isPluginScope(value: string): value is PluginScope {
  return (PLUGIN_SCOPES as readonly string[]).includes(value);
}

/**
 * The scope that lets this key make this call, or null. `HEAD` is read as `GET`. 'self' for `GET /plugins/me`.
 */
export function scopeFor(method: string, path: string, granted: readonly string[]): PluginScope | 'self' | null {
  const m = (method === 'HEAD' ? 'GET' : method.toUpperCase()) as Method;
  let p = path;
  try { p = decodeURIComponent(path); } catch { return null; }
  // A path that climbs or doubles slashes is never matched, whatever it decodes to.
  if (p.includes('..') || p.includes('//') || p.includes('\\')) return null;
  if (m === SELF[0] && SELF[1].test(path)) return 'self';
  for (const scope of granted) {
    if (!isPluginScope(scope)) continue;
    const allowed = SCOPE_RULES[scope].some(([rm, re, also]) =>
      rm === m && re.test(path) && (also ?? []).every((needed) => granted.includes(needed)));
    if (allowed) return scope;
  }
  return null;
}
