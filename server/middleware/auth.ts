import { Request, Response, NextFunction } from 'express';
import { timingSafeEqual } from 'crypto';
import { verifyToken, getUserCount, getUserById, verifyApiKey, type UserRole } from '../lib/auth.js';
import { getApiKey } from '../lib/telescopes.js';
import { isDeviceActive, touchDevice } from '../lib/devicePairing.js';
import { parseClientPlatform, type ClientApp } from '../lib/clientApp.js';
import { verifyDownloadToken } from '../lib/downloadToken.js';
import { sessionToken } from '../lib/sessionCookie.js';
import { PLUGIN_KEY_PREFIX, logPluginCall, verifyPluginKey } from '../lib/plugins/store.js';
import { scopeFor } from '../lib/plugins/scopes.js';

/** A plugin key sent as `Authorization: Bearer nebp-…` or `X-API-Key: nebp-…`, if any. */
function candidatePluginKey(req: Request): string | null {
  const bearer = (req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i)?.[1];
  if (bearer?.startsWith(PLUGIN_KEY_PREFIX)) return bearer;
  const header = req.headers['x-api-key'];
  return typeof header === 'string' && header.startsWith(PLUGIN_KEY_PREFIX) ? header : null;
}

/** Constant-time string comparison for the API key check below, so a wrong
 *  guess can't be distinguished from a right one by response timing.
 *  timingSafeEqual throws on unequal-length buffers rather than returning
 *  false, so the length check has to come first — an acceptable leak (key
 *  length, not content) that's how Node's own docs recommend using it. */
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

interface TokenIdentity {
  userId: string;
  username: string;
  role: UserRole;
  /** The token belongs to a paired device (it carries a `jti`). */
  viaDevice?: boolean;
}
interface TokenRejection {
  status: number;
  code: string;
  message: string;
}

/**
 * Resolves a verified JWT payload against live DB state and decides whether
 * the request may proceed. Shared by the Bearer and X-API-Key branches below
 * so the two auth paths can't silently drift apart.
 *
 * For device-scoped tokens (`jti` set): besides the existing revocation
 * check, the owning user is looked up fresh and the ROLE IS TAKEN FROM THE
 * DB, never from the JWT claim. This closes two gaps a device token could
 * otherwise exploit for up to its 30-day expiry: a deleted user's device
 * token stops authenticating (no user row to resolve), and a demoted
 * admin's device token stops carrying admin rights (role is re-read live,
 * not trusted from the signed-but-stale claim).
 *
 * For login tokens (no `jti`): the tokenVersion check is unchanged, which is
 * how password changes already invalidate them, but the ROLE is now taken from
 * the DB here too. Trusting the signed claim meant a role change did not reach
 * an already-issued token at all: a demoted admin kept admin rights (user
 * management, library deletes, folder import, satellite detect) until the
 * 30-day expiry or a password change, while `/auth/me` reported the live role,
 * so the UI showed "viewer" and the server still authorized admin. The lookup
 * below replaces the separate tokenVersion query, so it costs the same single
 * SELECT by primary key.
 */
function resolveTokenAuth(payload: ReturnType<typeof verifyToken>, app: ClientApp | null): TokenIdentity | TokenRejection {
  if (payload.jti) {
    if (!isDeviceActive(payload.jti)) {
      return { status: 401, code: 'DEVICE_REVOKED', message: 'This device has been disconnected.' };
    }
    const owner = getUserById(payload.userId);
    if (!owner) {
      return { status: 401, code: 'USER_NOT_FOUND', message: 'Account no longer exists. Please log in again.' };
    }
    touchDevice(payload.jti, app);
    return { userId: owner.id, username: owner.username, role: owner.role, viaDevice: true };
  }

  // Login token: one lookup by primary key serves both checks. tokenVersion
  // catches a password change (version 0 is the default for existing
  // accounts); the role comes from the same row so a role change takes effect
  // on tokens that are already out in the world. The token itself stays valid
  // (the holder is not logged out), they simply stop being admin.
  const owner = getUserById(payload.userId);
  if (!owner) {
    return { status: 401, code: 'USER_NOT_FOUND', message: 'Account no longer exists. Please log in again.' };
  }
  if ((payload.tokenVersion ?? 0) !== owner.tokenVersion) {
    return { status: 401, code: 'SESSION_INVALIDATED', message: 'Session invalidated. Please log in again.' };
  }
  return { userId: owner.id, username: owner.username, role: owner.role };
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.userRole !== 'admin') {
    res.apiError(403, 'FORBIDDEN', 'This action requires admin access.');
    return;
  }
  next();
}

/**
 * Authentication middleware — accepts either:
 *   1. JWT token via `Authorization: Bearer <token>` (from user login)
 *   2. API key via `X-API-Key: <key>` header (for programmatic access)
 *
 * NOTE: The `?apiKey=` query-string fallback was REMOVED in round 2 of the
 * audit. Query strings end up in proxy access logs and browser history, which
 * leaks credentials. Use the `X-API-Key` header instead.
 *
 * When no API key is configured and no users exist, only safe (GET) and
 * auth-bootstrap paths are allowed without authentication (initial setup).
 * Writes are denied until the first user registers, closing the window where
 * a LAN-exposed fresh install was wide open (audit 2.3).
 */
export function apiAuth(req: Request, res: Response, next: NextFunction) {
  // Skip auth for public auth endpoints only.
  // User-management routes (/auth/users*) still require a valid token.
  // Single sign-on: /start and /callback are browser navigations before any session exists, and /native/exchange is how an
  // app trades its one-time code (plus PKCE verifier) for a device token. /auth/oidc/link and the settings stay authenticated.
  const PUBLIC_AUTH = ['/auth/login', '/auth/register', '/auth/status', '/auth/oidc/start', '/auth/oidc/callback', '/auth/oidc/native/confirm', '/auth/oidc/native/exchange'];
  if (PUBLIC_AUTH.some(p => req.path === p || req.path.startsWith(p + '?'))) {
    return next();
  }

  // TV pairing: /pair/start and /pair/poll are reached *before* the device
  // has a token. /pair/lookup and /pair/approve still require a logged-in
  // user and fall through to the regular auth path below.
  if (req.path === '/pair/start' || req.path === '/pair/poll') {
    return next();
  }

  // Skip auth for the health endpoint so Docker/orchestrator healthchecks
  // can probe it without credentials.
  if (req.path === '/health') {
    return next();
  }

  // The plugin reference JSON Schemas (routes/plugins.ts): generated from code, nothing about this server in them,
  // and fetched by editors from a manifest's `$schema` without credentials.
  if ((req.method === 'GET' || req.method === 'HEAD') && /^\/plugins\/schema(?:\/[a-z]+\.json)?\/?$/.test(req.path)) {
    return next();
  }

  // The native menubar app polls this to pick up applyRequested and mirror the
  // user's channel/auto-update preference onto Sparkle. It has no auth token,
  // and the response is version-status only — nothing sensitive. Writes
  // (POST /meta/update/apply) are still guarded by requireAdmin separately.
  if (req.path === '/meta/update' && (req.method === 'GET' || req.method === 'HEAD')) {
    return next();
  }

  // Skip auth for file-serving endpoints that browsers load via <img> tags or
  // direct navigation — these cannot send Authorization headers. Path-derived
  // bytes, no session header. The whole-object ZIP ("Download All") is NOT in
  // this list: it goes through a signed `?t=` token instead (see the dedicated
  // block below), because a ZIP of everything is both sensitive and expensive
  // and does not need to be a bare public URL the way an <img> src does.
  //
  // READ METHODS ONLY. Several of these prefixes also host a mutating route:
  // `DELETE /library/file` and `DELETE /telescope/files` both sit behind
  // `requireAdmin`. If the bypass covered them it would strip `req.userRole`
  // before that guard ran, so the guard would 403 EVERY caller including a real
  // admin, making the route impossible to use (regression seen 2026-08).
  //
  // Anchored explicitly to "?", "/", or end-of-path. Using \b after the path
  // matched arbitrary characters (e.g. `/library/file%00something`) because \b
  // is a word-boundary check, not a path-segment check.
  const isReadMethod = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';

  // Whole-object ZIP download. A browser <a download> click cannot send an
  // Authorization header, so the SPA first calls the authenticated
  // `POST /library/download/objects/:id/link` to mint a short-lived signed
  // token and the browser then GETs this route with `?t=<token>`. The token is
  // bound to this exact path and expires in minutes (see lib/downloadToken.ts).
  // An ordinary authenticated request (fetch with Bearer) has no `t` and just
  // falls through to the normal auth path below. The `[^/]+` segment keeps the
  // POST sub-routes (`/subframes`, `/subframe-filters`, `/link`) out of this.
  if (isReadMethod && /^\/library\/download\/objects\/[^/]+\/?$/.test(req.path)) {
    const t = req.query.t;
    let scope = req.path;
    try { scope = decodeURIComponent(req.path); } catch { /* keep raw */ }
    if (typeof t === 'string' && verifyDownloadToken(t, scope)) {
      return next();
    }
  }

  // Calibration bundle ZIP — same signed-`?t=` pattern as the whole-object ZIP
  // above (a browser <a download> click cannot send an Authorization header),
  // just with an opaque bundle id in place of an object id. See
  // `POST /library/calibrations/download/link` in routes/library.ts.
  if (isReadMethod && /^\/library\/calibrations\/download\/[^/]+\/?$/.test(req.path)) {
    const t = req.query.t;
    let scope = req.path;
    try { scope = decodeURIComponent(req.path); } catch { /* keep raw */ }
    if (typeof t === 'string' && verifyDownloadToken(t, scope)) {
      return next();
    }
  }

  if (
    isReadMethod && (
      req.path.match(/^\/library\/file(\?|\/|$)/) ||
      req.path.match(/^\/library\/file\/thumbnail(\?|\/|$)/) ||
      // <video src> and the native clients' AVPlayer/ExoPlayer cannot send an
      // Authorization header, same as <img>. Path-derived bytes, contained to the
      // library root by the route.
      req.path.match(/^\/library\/video(\?|\/|$)/) ||
      req.path.match(/^\/library\/fits-thumbnail(\?|\/|$)/) ||
      req.path.match(/^\/library\/tiff-thumbnail(\?|\/|$)/) ||
      req.path.match(/^\/library\/objects\/[^/]+\/thumbnail(\?|\/|$)/) ||
      // Observing-site pictures: <img> sends no header. The id is a random UUID and the route only
      // reads (writes stay behind requireAdmin).
      req.path.match(/^\/sites\/photos\/[0-9a-f-]{36}(\?|\/|$)/) ||
      // The owner's picture of a telescope: <img> sends no header. Random UUID id, read only.
      req.path.match(/^\/telescopes\/[0-9a-f-]{36}\/photo(\?|$)/) ||
      req.path.match(/^\/library\/processed-images\//) ||
      // Fixed built-in artwork for the gallery-image picker; <img> sends no header.
      req.path.match(/^\/library\/builtin-art\/[a-z]+(\?|$)/) ||
      // Pre-built subframe ZIPs served by one-time token (the token IS the
      // credential — see the 3-phase flow in routes/library.ts). The
      // whole-object ZIP route (`/library/download/objects/:id`) is handled
      // separately above via a signed `?t=` token.
      req.path.match(/^\/library\/download\/tmp\//) ||
      req.path.match(/^\/telescope\/files(\?|\/|$)/) ||
      req.path.match(/^\/telescope\/objects\/[^/]+\/thumbnail(\?|\/|$)/) ||
      // The same thumbnail through the deprecated `/seestar/*` alias, so the rewrite
      // does not turn an unauthenticated <img> request into a 401. Mirrors the line
      // above; remove it with the alias in server/routes/seestarLegacy.ts.
      req.path.match(/^\/seestar\/objects\/[^/]+\/thumbnail(\?|\/|$)/) ||
      req.path.match(/^\/reports\/session\//) ||
      req.path.match(/^\/catalog\/[^/]+\/image(\?|\/|$)/) ||
      req.path.match(/^\/catalog\/[^/]+\/sky(\?|\/|$)/) ||
      // A sky cutout at a position rather than an object: same rendering, same read-only rule, for the mosaic builder.
      req.path.match(/^\/catalog\/sky(\?|$)/)
    )
  ) {
    return next();
  }

  // A plugin's key (nebp-…, Bearer or X-API-Key). It carries no user and no role: the call goes through only if one of
  // the plugin's approved scopes lists it (see lib/plugins/scopes.ts), and every call is logged under the plugin's name.
  const pluginKey = candidatePluginKey(req);
  if (pluginKey) {
    const check = verifyPluginKey(pluginKey);
    if (!check.ok) {
      if (check.reason === 'paused') res.apiError(403, 'PLUGIN_PAUSED', `${check.name ?? 'This plugin'} is paused in Settings → Plugins.`);
      else res.apiError(401, 'PLUGIN_KEY_INVALID', 'This plugin key is not valid. It may have been rotated, or the plugin removed.');
      return;
    }
    // Taken now: by the time the response is sent, req.path is relative to the router that answered.
    const method = req.method || 'GET';
    const path = req.path;
    const scope = scopeFor(method, path, check.scopes);
    res.on('finish', () => logPluginCall(check.pluginId, method, path, res.statusCode));
    if (!scope) {
      res.apiError(403, 'PLUGIN_SCOPE', `${check.name}'s key does not allow ${method} ${path}.`);
      return;
    }
    req.plugin = { id: check.pluginId, name: check.name, scopes: check.scopes, scope };
    return next();
  }

  // Try JWT token first (from Authorization: Bearer header)
  // \s+ followed by .+ are adjacent quantifiers over overlapping character
  // classes (both match a space) — worst-case quadratic backtracking on a
  // client-controlled header. \S+ for the token is disjoint from \s+ (a JWT
  // never contains whitespace anyway), which removes the ambiguity entirely.
  const bearerMatch = (req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i);
  // The web session lives in an httpOnly cookie; native clients keep using the Bearer token.
  const token = bearerMatch ? bearerMatch[1] : sessionToken(req);
  if (token) {

    // Try as JWT first
    try {
      const payload = verifyToken(token);
      const identity = resolveTokenAuth(payload, parseClientPlatform(req.headers['x-client-platform']));
      if ('status' in identity) {
        res.apiError(identity.status, identity.code, identity.message);
        return;
      }
      // Attach user info to request for downstream use
      req.userId = identity.userId;
      req.username = identity.username;
      req.userRole = identity.role;
      if (identity.viaDevice) req.viaDeviceToken = true;
      return next();
    } catch {
      // Not a valid JWT — try as API key below
    }

    // Personal API key (neb-…): acts as its owner, with the owner's role.
    const personal = verifyApiKey(token);
    if (personal) {
      req.userId = personal.userId;
      req.username = personal.username;
      req.userRole = personal.role;
      req.viaApiKey = true;
      return next();
    }

    // Legacy global API key — API key holders get admin access
    const configuredKey = getApiKey();
    if (configuredKey && safeEqual(token, configuredKey)) {
      req.userRole = 'admin';
      return next();
    }
  }

  // Try X-API-Key header
  const rawHeaderKey = req.headers['x-api-key'];
  const headerKey = typeof rawHeaderKey === 'string' ? rawHeaderKey : undefined;
  if (headerKey) {
    const personal = verifyApiKey(headerKey);
    if (personal) {
      req.userId = personal.userId;
      req.username = personal.username;
      req.userRole = personal.role;
      req.viaApiKey = true;
      return next();
    }
    const configuredKey = getApiKey();
    if (configuredKey && safeEqual(headerKey, configuredKey)) {
      req.userRole = 'admin';
      return next();
    }
    // Also try as JWT
    try {
      const payload = verifyToken(headerKey);
      const identity = resolveTokenAuth(payload, parseClientPlatform(req.headers['x-client-platform']));
      if ('status' in identity) {
        res.apiError(identity.status, identity.code, identity.message);
        return;
      }
      req.userId = identity.userId;
      req.username = identity.username;
      req.userRole = identity.role;
      if (identity.viaDevice) req.viaDeviceToken = true;
      return next();
    } catch { /* not a JWT */ }
  }

  // The `?apiKey=` query-string fallback was removed: query parameters end up
  // in HTTP access logs, browser history, and Referer headers. Use the
  // `X-API-Key` header (or `Authorization: Bearer`) instead.

  // No auth provided — check if auth is required
  const configuredKey = getApiKey();
  let hasUsers = false;
  try {
    hasUsers = getUserCount() > 0;
  } catch (err) {
    // DB unavailable: fail closed — never silently grant admin
    console.error('[auth] DB unavailable during open-access check, denying request:', err);
    res.apiError(503, 'SERVICE_UNAVAILABLE', 'Database unavailable');
    return;
  }

  // If no API key configured AND no users exist, allow open access for SAFE
  // requests only (GETs + the auth/pair/health bootstrap surface). State-
  // changing methods are denied so a LAN-exposed fresh install can't be
  // mutated by an unauthenticated network neighbor. The onboarding flow
  // calls POST /auth/register first (which is in the PUBLIC_AUTH list above
  // and bypasses this branch), then attaches the issued Bearer token to
  // every subsequent write.
  //
  // The role granted here is `viewer`, NOT `admin`. Admin-on-reads meant that
  // any LAN neighbor could hit the admin-gated GETs on an unconfigured
  // install: `GET /storage/browse` alone is an arbitrary-filesystem directory
  // listing, alongside /storage/volumes, /storage/db-backups, /devices/admin/all
  // and /auth/users. Nothing in the first-run flow needs those before the first
  // user exists (the SPA's pre-auth boot only calls /auth/status, and the
  // folder pickers that use /storage/* are Settings and Import surfaces that
  // are reached with the admin token minted by registration); after registering,
  // the user is an admin and every one of them works as before.
  if (!configuredKey && !hasUsers) {
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      req.userRole = 'viewer';
      return next();
    }
    res.apiError(401, 'SETUP_REQUIRED',
      'Create the first user account before performing write operations.');
    return;
  }

  res.apiError(401, 'AUTH_REQUIRED',
    'Authentication required. Use Authorization: Bearer <token> from /auth/login, or X-API-Key header.');
}
