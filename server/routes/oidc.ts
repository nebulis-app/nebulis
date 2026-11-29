/**
 * Single sign-on (OIDC), mounted at /api/v1/auth/oidc. Sits alongside password sign-in; an admin turns it on in Settings.
 *
 *   GET  /start              public. Begins a sign-in (mode=login, or mode=native for the apps) and redirects to the provider.
 *   GET  /link               signed in. Begins linking a provider identity to the current account.
 *   GET  /callback           public. The provider's redirect target; finishes whichever flow started.
 *   POST /native/exchange    public. An app trades its one-time code and PKCE verifier for a device token.
 *   GET|PUT /settings, POST /settings/test   admin.
 *   GET /identities, DELETE /identities/:id  signed in; the caller's own linked identities.
 *
 * After a browser sign-in the callback answers 200 with a meta-refresh page rather than a 302: the session cookie is
 * SameSite=Strict, and a browser drops it on a redirect chain that began on the provider's site, so a 302 would land the user
 * signed out. The page's refresh is a fresh same-site navigation, which carries it.
 */
import { createHash } from 'crypto';
import express, { Router, type Request, type Response } from 'express';
import { escapeHtml } from '../lib/escapeHtml.js';
import { requireAdmin } from '../middleware/auth.js';
import { authRateLimit, clientIp, noteAuthFailure } from '../middleware/authRateLimit.js';
import { createOidcUser, findUsersByEmail, getUserById, issueLoginToken, OIDC_PASSWORD_SENTINEL, type User } from '../lib/auth.js';
import { readCookie, secure, setSessionCookie } from '../lib/sessionCookie.js';
import { isPkceBoundPairing, pollPairing, startApprovedPairing } from '../lib/devicePairing.js';
import { logEvent } from '../lib/systemLog.js';
import { getOidcConfig, getOidcConfigForAdmin, isEmailMatchAllowed, isOidcUsable, redirectUriFor, saveOidcConfig, type OidcConfig } from '../lib/oidc/config.js';
import { exchangeCode, buildAuthorizationUrl, resetDiscoveryCache, testDiscovery, type OidcClaims } from '../lib/oidc/client.js';
import { findUserIdByIdentity, hasIdentityForIssuer, isIdentityBlocked, linkIdentity, listIdentities, touchIdentity, unlinkIdentity } from '../lib/oidc/identities.js';
import {
  consumeNativeConfirmation,
  consumeTx,
  createNativeConfirmation,
  createTx,
  sanitizeReturnTo,
  TX_TTL_MS,
  type OidcTx,
} from '../lib/oidc/transactions.js';
import { OidcNativeExchangeBodySchema, OidcSettingsBodySchema } from '../lib/oidc/schemas.js';

const router = Router();

const TX_COOKIE = 'nebulis_oidc_tx';
const CONFIRM_COOKIE = 'nebulis_oidc_confirm';
const TX_COOKIE_PATH = '/api/v1/auth/oidc';
const NATIVE_REDIRECT = 'nebulis://oidc';
const ACCOUNT_SIGN_IN_PAGE = '/settings?tab=account&section=sso';
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;
/** How old a provider sign-in may be when linking, allowing for a provider clock that runs behind. */
const LINK_AUTH_SKEW_SEC = 120;
/** The confirm page posts to this server, which answers with a redirect into the app: form-action must allow both, or the
 *  browser silently drops the redirect. The rest is tighter than the site's policy, since the page loads nothing. */
const CONFIRM_PAGE_CSP = "default-src 'self'; style-src 'unsafe-inline'; form-action 'self' nebulis:; base-uri 'none'; frame-ancestors 'none'";

/** Browsers reach single sign-on at the public URL, so an https one means its cookies are https only. */
function httpsCookies(): boolean {
  return secure() || getOidcConfig().publicBaseUrl.toLowerCase().startsWith('https:');
}

export type OidcErrorCode = 'oidc_disabled' | 'state_mismatch' | 'provider_error' | 'not_linked' | 'already_linked' | 'invalid_grant' | 'wrong_address';

/** 200 page that moves on to `path` (same-site) with a fresh navigation. See the header comment for why it is not a 302. */
function sendRefresh(res: Response, path: string): void {
  const target = escapeHtml(path);
  res
    .status(200)
    .set('Content-Type', 'text/html; charset=utf-8')
    .set('Cache-Control', 'no-store')
    .send(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${target}"><title>Signing in</title><a href="${target}">Continue</a>`);
}

/** The same-origin page that asks before an app gets a sign-in. A form POST, so nothing happens without a click. */
function sendNativeConfirmPage(res: Response, confirmId: string, username: string, deviceName: string): void {
  const user = escapeHtml(username);
  const device = escapeHtml(deviceName);
  res
    .status(200)
    .set('Content-Type', 'text/html; charset=utf-8')
    .set('Cache-Control', 'no-store')
    .set('Content-Security-Policy', CONFIRM_PAGE_CSP)
    .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in the Nebulis app</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0f17;color:#e2e8f0;font:16px/1.5 system-ui,sans-serif;padding:16px}main{max-width:360px;background:#111827;border:1px solid #1f2937;border-radius:16px;padding:28px}h1{font-size:19px;margin:0 0 8px}p{color:#94a3b8;margin:0 0 20px}button,a{display:block;width:100%;box-sizing:border-box;text-align:center;border-radius:12px;padding:11px;font:inherit;font-weight:600;text-decoration:none}button{background:#f59e0b;color:#111827;border:0;cursor:pointer;margin-bottom:10px}a{color:#94a3b8;border:1px solid #1f2937}</style></head>
<body><main><h1>Sign in the Nebulis app?</h1><p>The Nebulis app on <strong>${device}</strong> will be signed in as <strong>${user}</strong>. Only continue if you just started this from that app.</p>
<form method="post" action="${TX_COOKIE_PATH}/native/confirm"><input type="hidden" name="confirmId" value="${escapeHtml(confirmId)}"><button type="submit">Sign in the app</button></form>
<a href="${NATIVE_REDIRECT}?error=canceled">Cancel</a></main></body></html>`);
}

function loginErrorPath(code: OidcErrorCode): string {
  return `/?oidcError=${code}`;
}

function setTxCookie(res: Response, bindingId: string): void {
  // Lax, not Strict: it has to come back on the provider's top-level redirect to /callback.
  res.cookie(TX_COOKIE, bindingId, { httpOnly: true, sameSite: 'lax', secure: httpsCookies(), path: TX_COOKIE_PATH, maxAge: TX_TTL_MS });
}

function clearTxCookie(res: Response): void {
  res.clearCookie(TX_COOKIE, { httpOnly: true, sameSite: 'lax', secure: httpsCookies(), path: TX_COOKIE_PATH });
}

function queryString(req: Request, key: string): string | undefined {
  const v = req.query[key];
  return typeof v === 'string' ? v : undefined;
}

async function redirectToProvider(res: Response, tx: OidcTx): Promise<void> {
  const cfg = getOidcConfig();
  const url = await buildAuthorizationUrl(cfg, tx);
  setTxCookie(res, tx.bindingId);
  res.redirect(302, url.toString());
}

/** Failures that look like someone trying codes or replaying attempts. Only these count toward the per-IP lockout, which
 *  also guards password sign-in: a cancel, or a provider that is down or misconfigured, must not lock everyone out of
 *  passwords (behind a proxy everyone can share one address). */
const COUNTED_FAILURES: ReadonlySet<OidcErrorCode> = new Set(['state_mismatch', 'invalid_grant']);
const MAX_DETAIL = 64;

/** `detail` is free text from the provider or a library error; it is cut short, and never carries an email. */
/** `countable` is false when the browser holds no attempt of its own: any web page can send a browser to these addresses,
 *  and counting that would let it lock the person out of signing in. */
function logFailure(req: Request, code: OidcErrorCode, detail?: string, extra?: Record<string, string>, countable = true): void {
  if (countable && COUNTED_FAILURES.has(code)) noteAuthFailure(req);
  logEvent({
    category: 'auth',
    event: 'oidc_failed',
    level: 'warning',
    message: `Single sign-on failed (${code}).`,
    ip: clientIp(req),
    metadata: { code, ...(detail ? { detail: detail.slice(0, MAX_DETAIL) } : {}), ...extra },
  });
}

/** A short, stable stand-in for a provider subject: enough to match log lines, not to identify the person. */
function subjectRef(subject: string): string {
  return createHash('sha256').update(subject).digest('hex').slice(0, 12);
}

/**
 * The cookie that binds an attempt lives on the address the browser used, and the provider returns to the configured
 * public URL. When they differ (opened on localhost, the configured URL is the LAN IP) the attempt can only fail, so the
 * browser is first moved to the configured address. `hop=1` marks the moved request: a proxy that rewrites Host (Vite in
 * development) then costs one extra redirect, never a loop.
 */
function configuredAddressRedirect(req: Request, publicBaseUrl: string): URL | null {
  if (queryString(req, 'hop') === '1') return null;
  let configured: URL;
  try {
    configured = new URL(publicBaseUrl);
  } catch {
    return null;
  }
  const sameHost = (req.host ?? '').toLowerCase() === configured.host.toLowerCase();
  // A plain-http visit to an https address would lose the Secure cookie. Behind a proxy that does not say it used https,
  // this costs one extra redirect (hop=1 stops a second).
  if (sameHost && !(configured.protocol === 'https:' && !req.secure)) return null;
  return configured;
}

/** True when `from` (an origin the page reports) is a different host than the configured public URL. Unparseable: false. */
function differsFromConfigured(from: string, publicBaseUrl: string): boolean {
  try {
    const page = new URL(from);
    const configured = new URL(publicBaseUrl);
    if (configured.protocol === 'https:' && page.protocol === 'http:') return true;
    return page.host.toLowerCase() !== configured.host.toLowerCase();
  } catch {
    return false;
  }
}

router.get('/start', authRateLimit, async (req: Request, res: Response) => {
  const native = queryString(req, 'mode') === 'native';
  if (!isOidcUsable()) {
    if (native) res.redirect(302, `${NATIVE_REDIRECT}?error=oidc_disabled`);
    else res.redirect(302, loginErrorPath('oidc_disabled'));
    return;
  }
  const moveTo = configuredAddressRedirect(req, getOidcConfig().publicBaseUrl);
  if (moveTo) {
    const target = new URL(`${moveTo.origin}${TX_COOKIE_PATH}/start`);
    for (const [key, value] of Object.entries(req.query)) if (typeof value === 'string') target.searchParams.set(key, value);
    target.searchParams.set('hop', '1');
    res.redirect(302, target.toString());
    return;
  }
  const challenge = queryString(req, 'challenge');
  if (native && (!challenge || !CHALLENGE_RE.test(challenge))) {
    res.apiError(400, 'INVALID_CHALLENGE', 'challenge must be a base64url S256 PKCE challenge');
    return;
  }
  const tx = native
    ? createTx({ mode: 'native', returnTo: '/', ip: clientIp(req), nativeChallenge: challenge, deviceName: (queryString(req, 'deviceName') ?? '').slice(0, 80) || undefined })
    : createTx({ mode: 'login', ip: clientIp(req), returnTo: sanitizeReturnTo(req.query.returnTo) });
  try {
    await redirectToProvider(res, tx);
  } catch (err) {
    consumeTx(tx.state, tx.bindingId);
    logFailure(req, 'provider_error', err instanceof Error ? err.message : undefined);
    if (native) res.redirect(302, `${NATIVE_REDIRECT}?error=provider_error`);
    else res.redirect(302, loginErrorPath('provider_error'));
  }
});

router.get('/link', async (req: Request, res: Response) => {
  // Only a person's own session may link: not a personal API key acting as its owner, and not a paired device's token.
  if (!req.userId || req.viaApiKey || req.viaDeviceToken) {
    res.apiError(401, 'AUTH_REQUIRED', 'Sign in to link a single sign-on account.');
    return;
  }
  if (!isOidcUsable()) {
    sendRefresh(res, `${ACCOUNT_SIGN_IN_PAGE}&oidcError=oidc_disabled`);
    return;
  }
  // The session cookie belongs to the address in use, so the link cannot be carried over to the configured one. The Host
  // header cannot say which address that is (Vite, nginx and most proxies send the upstream's), so the page reports the
  // address it is on in `from`. It only chooses between "proceed" and "tell the person to switch", and the target comes
  // from the settings, so a forged value gains nothing. No hint means nothing to compare: proceed.
  const from = queryString(req, 'from');
  if (from && differsFromConfigured(from, getOidcConfig().publicBaseUrl)) {
    const configured = new URL(getOidcConfig().publicBaseUrl);
    res.redirect(302, `${configured.origin}${ACCOUNT_SIGN_IN_PAGE}&oidcError=wrong_address`);
    return;
  }
  const tx = createTx({ mode: 'link', ip: clientIp(req), returnTo: ACCOUNT_SIGN_IN_PAGE, userId: req.userId });
  try {
    await redirectToProvider(res, tx);
  } catch (err) {
    consumeTx(tx.state, tx.bindingId);
    logFailure(req, 'provider_error', err instanceof Error ? err.message : undefined);
    sendRefresh(res, `${ACCOUNT_SIGN_IN_PAGE}&oidcError=provider_error`);
  }
});

/**
 * The account a sign-in maps to: the linked one; else, when allowed, the single account whose email is the provider's
 * verified email (which is then linked, so later sign-ins follow the link and an email changed at the provider cannot move
 * the sign-in to another account); else, when allowed, a new viewer.
 *
 * An email only matches when the provider says it is verified, when exactly one account has it, and when that account has
 * no sign-in from this provider yet (a second person at the provider with the same email is not the first one).
 *
 * A removed link (unlink, password reset, deleted account) stays removed: neither matching nor account creation takes it,
 * only linking by hand. Matching is also skipped for a plain-http provider on a network (see isEmailMatchAllowed).
 *
 * Administrator accounts match too, so the one person who set this up is not asked to link by hand. The cost: a provider
 * that reports unchecked emails as verified (Authentik before 2025.10, or a mapping that restores that) with open sign-up would let anyone register an
 * admin's address and be signed in as that admin. That is why this is an admin's own switch, its text says so, and it only
 * suits a provider that checks who owns an email.
 */
function resolveSignInUser(claims: OidcClaims, cfg: OidcConfig): User | null {
  const linkedId = findUserIdByIdentity(claims.issuer, claims.subject);
  if (linkedId) {
    const user = getUserById(linkedId);
    if (user) touchIdentity(claims.issuer, claims.subject);
    return user ?? null;
  }
  if (isIdentityBlocked(claims.issuer, claims.subject)) return null;
  if (cfg.matchByEmail && isEmailMatchAllowed(cfg.issuerUrl) && claims.email && claims.emailVerified === true) {
    const matches = findUsersByEmail(claims.email);
    const [only] = matches;
    if (matches.length === 1 && !hasIdentityForIssuer(only.id, claims.issuer)) {
      linkIdentity(only.id, claims.issuer, claims.subject, claims.email);
      touchIdentity(claims.issuer, claims.subject);
      logEvent({
        category: 'auth',
        event: 'oidc_linked_by_email',
        message: `Linked a single sign-on account to "${only.username}" by its verified email.`,
        userId: only.id,
        username: only.username,
      });
      return only;
    }
  }
  if (!cfg.autoCreate) return null;
  const user = createOidcUser(claims, 'viewer');
  linkIdentity(user.id, claims.issuer, claims.subject, claims.email ?? '');
  touchIdentity(claims.issuer, claims.subject);
  logEvent({
    category: 'auth',
    event: 'oidc_user_created',
    message: `Created account "${user.username}" for a first single sign-on.`,
    userId: user.id,
    username: user.username,
  });
  return user;
}

router.get('/callback', authRateLimit, async (req: Request, res: Response) => {
  const binding = readCookie(req, TX_COOKIE);
  clearTxCookie(res);
  const state = queryString(req, 'state');
  const tx = state ? consumeTx(state, binding) : null;

  const fail = (code: OidcErrorCode, detail?: string, extra?: Record<string, string>): void => {
    logFailure(req, code, detail, extra);
    if (tx?.mode === 'native') res.redirect(302, `${NATIVE_REDIRECT}?error=${code}`);
    else if (tx?.mode === 'link') sendRefresh(res, `${ACCOUNT_SIGN_IN_PAGE}&oidcError=${code}`);
    else sendRefresh(res, loginErrorPath(code));
  };

  if (queryString(req, 'error')) {
    fail('provider_error', queryString(req, 'error'));
    return;
  }
  if (!tx) {
    logFailure(req, 'state_mismatch', undefined, undefined, binding !== null);
    sendRefresh(res, loginErrorPath('state_mismatch'));
    return;
  }
  const cfg = getOidcConfig();
  if (!isOidcUsable(cfg)) {
    fail('oidc_disabled');
    return;
  }

  let claims: OidcClaims;
  try {
    // Rebuilt from the configured public URL (never the Host header) so redirect_uri matches the authorization request.
    const callbackUrl = new URL(redirectUriFor(cfg));
    callbackUrl.search = new URL(req.originalUrl, 'http://placeholder').search;
    claims = await exchangeCode(cfg, callbackUrl, tx);
  } catch (err) {
    fail('provider_error', err instanceof Error ? err.message : undefined);
    return;
  }

  if (tx.mode === 'link') {
    const owner = tx.userId ? getUserById(tx.userId) : undefined;
    if (!owner) {
      fail('state_mismatch');
      return;
    }
    // prompt=login asked the provider to sign the person in again. If it says when that was and it was well before this
    // link started, it did not, and whoever's session was open would be the one linked.
    if (claims.authTime !== undefined && claims.authTime < Math.floor(tx.createdAt / 1000) - LINK_AUTH_SKEW_SEC) {
      fail('provider_error', 'sign-in was not repeated for linking');
      return;
    }
    const linked = linkIdentity(owner.id, claims.issuer, claims.subject, claims.email ?? '');
    if (!linked.ok) {
      fail('already_linked');
      return;
    }
    logEvent({
      category: 'auth',
      event: 'oidc_linked',
      message: `Linked a single sign-on account to "${owner.username}".`,
      userId: owner.id,
      username: owner.username,
      ip: clientIp(req),
    });
    sendRefresh(res, `${ACCOUNT_SIGN_IN_PAGE}&oidcLinked=1`);
    return;
  }

  const user = resolveSignInUser(claims, cfg);
  if (!user) {
    fail('not_linked', undefined, { issuer: claims.issuer, subjectRef: subjectRef(claims.subject) });
    return;
  }

  logEvent({
    category: 'auth',
    event: 'login_success',
    message: `Signed in as "${user.username}" with single sign-on.`,
    userId: user.id,
    username: user.username,
    ip: clientIp(req),
    metadata: { method: 'oidc', mode: tx.mode },
  });

  if (tx.mode === 'native') {
    // Nothing is issued yet. The person confirms in this browser first: a custom-scheme redirect can be caught by another
    // app that started the sign-in itself (RFC 8252, 8.6), and with a provider session already open nothing else would
    // have asked them.
    const pending = createNativeConfirmation({ userId: user.id, challenge: tx.nativeChallenge ?? '', deviceName: tx.deviceName ?? 'Device' });
    res.cookie(CONFIRM_COOKIE, pending.bindingId, { httpOnly: true, sameSite: 'strict', secure: httpsCookies(), path: TX_COOKIE_PATH, maxAge: TX_TTL_MS });
    sendNativeConfirmPage(res, pending.confirmId, user.username, pending.deviceName);
    return;
  }

  setSessionCookie(res, issueLoginToken(user).token, httpsCookies());
  sendRefresh(res, tx.returnTo);
});

router.post('/native/confirm', authRateLimit, express.urlencoded({ extended: false, limit: '2kb' }), (req: Request, res: Response) => {
  const binding = readCookie(req, CONFIRM_COOKIE);
  res.clearCookie(CONFIRM_COOKIE, { httpOnly: true, sameSite: 'strict', secure: httpsCookies(), path: TX_COOKIE_PATH });
  const body: unknown = req.body;
  const confirmId = typeof body === 'object' && body !== null && 'confirmId' in body && typeof body.confirmId === 'string' ? body.confirmId : '';
  const pending = confirmId ? consumeNativeConfirmation(confirmId, binding) : null;
  if (!pending || !getUserById(pending.userId)) {
    logFailure(req, 'state_mismatch', undefined, undefined, binding !== null);
    res.redirect(302, `${NATIVE_REDIRECT}?error=state_mismatch`);
    return;
  }
  const { deviceCode } = startApprovedPairing(pending.userId, pending.deviceName, { pkceChallenge: pending.challenge });
  logEvent({
    category: 'auth',
    event: 'oidc_app_confirmed',
    message: `Confirmed a single sign-on for the app on "${pending.deviceName}".`,
    userId: pending.userId,
    ip: clientIp(req),
    metadata: { deviceName: pending.deviceName },
  });
  res.redirect(302, `${NATIVE_REDIRECT}?code=${encodeURIComponent(deviceCode)}`);
});

router.post('/native/exchange', authRateLimit, (req: Request, res: Response) => {
  const parsed = OidcNativeExchangeBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const { code, codeVerifier } = parsed.data;
  // Only codes single sign-on issued (rows with a PKCE challenge) are redeemable here; the challenge itself is checked inside
  // pollPairing. An ordinary QR code is refused before polling, so it is not consumed.
  const result = isPkceBoundPairing(code) ? pollPairing(code, { codeVerifier }) : null;
  if (result?.status !== 'approved') {
    logFailure(req, 'invalid_grant');
    res.apiError(400, 'INVALID_GRANT', 'This sign-in code is invalid or has expired. Please sign in again.');
    return;
  }
  res.apiSuccess({ token: result.token, user: result.user, deviceId: result.deviceId });
});

router.get('/settings', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(getOidcConfigForAdmin());
});

router.put('/settings', requireAdmin, (req: Request, res: Response) => {
  const parsed = OidcSettingsBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  // Email matching signs people in by the email on their account, so the admin turning it on needs one on their own, or
  // they would switch it on and not be able to use it themselves. (A global API key has no account to check.)
  if (parsed.data.enabled && parsed.data.matchByEmail && req.userId && !getUserById(req.userId)?.email) {
    res.apiError(422, 'EMAIL_REQUIRED', 'Set an email on your own account first (Settings, Account, Users). Single sign-on signs people in by email, so your account needs one to sign in.');
    return;
  }
  saveOidcConfig(parsed.data);
  resetDiscoveryCache();
  logEvent({
    category: 'auth',
    event: 'oidc_settings_changed',
    message: parsed.data.enabled ? 'Single sign-on settings saved (on).' : 'Single sign-on settings saved (off).',
    userId: req.userId,
    username: req.username,
    ip: clientIp(req),
  });
  res.apiSuccess(getOidcConfigForAdmin());
});

router.post('/settings/test', requireAdmin, async (req: Request, res: Response) => {
  const parsed = OidcSettingsBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body');
    return;
  }
  const body = parsed.data;
  if (!body.issuerUrl) {
    res.apiError(422, 'VALIDATION_ERROR', 'issuerUrl is required');
    return;
  }
  const clientSecret = body.clientSecret === undefined || body.clientSecret === null ? getOidcConfig().clientSecret : body.clientSecret;
  res.apiSuccess(await testDiscovery({ issuerUrl: body.issuerUrl, clientId: body.clientId, clientSecret }));
});

router.get('/identities', (req: Request, res: Response) => {
  if (!req.userId || req.viaApiKey || req.viaDeviceToken) {
    res.apiError(401, 'AUTH_REQUIRED', 'Authentication required');
    return;
  }
  res.apiSuccess(listIdentities(req.userId));
});

router.delete('/identities/:id', (req: Request, res: Response) => {
  // Same rule as /link: a personal API key acting as its owner does not manage how that owner signs in.
  if (!req.userId || req.viaApiKey || req.viaDeviceToken) {
    res.apiError(401, 'AUTH_REQUIRED', 'Authentication required');
    return;
  }
  const id = String(req.params.id);
  // An account single sign-on created has no password; its last linked sign-in is its only way in.
  const owner = getUserById(req.userId);
  const mine = listIdentities(req.userId);
  if (owner?.passwordHash === OIDC_PASSWORD_SENTINEL && mine.length === 1 && mine[0].id === id) {
    res.apiError(409, 'LAST_SIGN_IN', 'This is the only way into this account. Ask an admin to set a password first.');
    return;
  }
  if (!unlinkIdentity(req.userId, id)) {
    res.apiError(404, 'NOT_FOUND', 'No such linked sign-in.');
    return;
  }
  logEvent({
    category: 'auth',
    event: 'oidc_unlinked',
    message: `Unlinked a single sign-on account from "${req.username ?? req.userId}".`,
    userId: req.userId,
    username: req.username,
    ip: clientIp(req),
  });
  res.apiSuccess({ ok: true });
});

export { router as oidcRouter };
