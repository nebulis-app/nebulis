import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { createHash } from 'crypto';
import express from 'express';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { apiAuth } from '../../server/middleware/auth';
import { authRouter } from '../../server/routes/auth';
import { oidcRouter } from '../../server/routes/oidc';
import { pairRouter } from '../../server/routes/pair';
import { registerUser, createUser } from './helpers/oidcUsers';
import { saveOidcConfig } from '../../server/lib/oidc/config';
import { linkIdentity, findUserIdByIdentity } from '../../server/lib/oidc/identities';
import { resetDiscoveryCache } from '../../server/lib/oidc/client';
import { startFakeOidcProvider, type FakeOidcProvider } from '../helpers/fakeOidcProvider';
import db from '../../server/lib/db';
import { clearAuthRateLimits } from '../../server/middleware/authRateLimit';

let server: http.Server;
let baseUrl: string;
let idp: FakeOidcProvider;

beforeAll(async () => {
  idp = await startFakeOidcProvider();
  const app = express();
  app.set('trust proxy', false);
  app.use(express.json());
  app.use(apiEnvelope);
  app.use(apiAuth);
  app.use('/auth/oidc', oidcRouter);
  app.use('/auth', authRouter);
  app.use('/pair', pairRouter);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await idp.close();
});

function configure(overrides: Partial<Parameters<typeof saveOidcConfig>[0]> = {}): void {
  saveOidcConfig({
    enabled: true,
    issuerUrl: idp.issuer,
    clientId: idp.clientId,
    clientSecret: idp.clientSecret,
    // The public URL is this test server, so the provider redirects straight back to it.
    publicBaseUrl: `${baseUrl}/__public`,
    buttonLabel: 'Test IdP',
    scopes: 'openid profile email',
    autoCreate: false,
    // Off here so the older cases keep meaning what they did; the email cases below turn it on.
    matchByEmail: false,
    ...overrides,
  });
  resetDiscoveryCache();
}

beforeEach(() => {
  clearAuthRateLimits();
  db.prepare('DELETE FROM users').run();
  db.prepare('DELETE FROM userIdentities').run();
  db.prepare('DELETE FROM oidcConfig').run();
  idp.setClaims({ sub: 'sub-1', email: 'alice@example.com', preferred_username: 'alice', name: 'Alice' });
});

function cookieFrom(res: Response, name: string): string | null {
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const at = pair.indexOf('=');
    if (pair.slice(0, at) === name) return pair.slice(at + 1);
  }
  return null;
}

function refreshTarget(html: string): string | null {
  const m = html.match(/http-equiv="refresh" content="0;url=([^"]*)"/);
  return m ? m[1].replace(/&amp;/g, '&') : null;
}

/** Runs /start (or /link) → provider → callback. Returns the callback response. */
async function signIn(startPath: string, opts: { headers?: Record<string, string>; dropBinding?: boolean } = {}) {
  const start = await fetch(`${baseUrl}${startPath}`, { redirect: 'manual', headers: opts.headers });
  expect(start.status).toBe(302);
  const binding = cookieFrom(start, 'nebulis_oidc_tx');
  const toIdp = await fetch(start.headers.get('location')!, { redirect: 'manual' });
  expect(toIdp.status).toBe(302);
  // The provider sends the browser to <publicBaseUrl>/api/v1/auth/oidc/callback; the test server mounts it at /auth/oidc.
  const back = new URL(toIdp.headers.get('location')!);
  const callbackUrl = `${baseUrl}/auth/oidc/callback${back.search}`;
  const callback = await fetch(callbackUrl, {
    redirect: 'manual',
    headers: opts.dropBinding || !binding ? {} : { cookie: `nebulis_oidc_tx=${binding}` },
  });
  return { start, binding, callback, callbackUrl };
}

/** An app sign-in through to the code: provider, then the browser's confirmation click. */
async function nativeCode(challenge: string, deviceName = 'My Phone'): Promise<string> {
  const { callback } = await signIn(`/auth/oidc/start?mode=native&challenge=${challenge}&deviceName=${encodeURIComponent(deviceName)}`);
  expect(callback.status).toBe(200);
  const html = await callback.text();
  const confirmId = html.match(/name="confirmId" value="([^"]+)"/)![1];
  const res = await fetch(`${baseUrl}/auth/oidc/native/confirm`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `nebulis_oidc_confirm=${cookieFrom(callback, 'nebulis_oidc_confirm')}` },
    body: `confirmId=${encodeURIComponent(confirmId)}`,
  });
  expect(res.status).toBe(302);
  const loc = new URL(res.headers.get('location')!);
  expect(loc.protocol).toBe('nebulis:');
  return loc.searchParams.get('code')!;
}

describe('OIDC routes', () => {
  it('start returns oidc_disabled when off', async () => {
    const res = await fetch(`${baseUrl}/auth/oidc/start`, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/?oidcError=oidc_disabled');
  });

  it('start sets Lax tx cookie and redirects to provider authorize', async () => {
    configure();
    const res = await fetch(`${baseUrl}/auth/oidc/start?returnTo=/nights`, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')!.startsWith(`${idp.issuer}/authorize?`)).toBe(true);
    const raw = res.headers.getSetCookie().find((c) => c.startsWith('nebulis_oidc_tx='))!;
    expect(raw).toMatch(/SameSite=Lax/i);
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/Path=\/api\/v1\/auth\/oidc/);
  });

  it('login: linked identity signs in', async () => {
    configure();
    const alice = await registerUser('alice-local', 'password1');
    linkIdentity(alice.id, idp.issuer, 'sub-1', 'alice@example.com');
    const { callback } = await signIn('/auth/oidc/start?returnTo=/nights');
    expect(callback.status).toBe(200);
    const session = cookieFrom(callback, 'nebulis_session');
    expect(session).toBeTruthy();
    expect(refreshTarget(await callback.text())).toBe('/nights');
    const me = await fetch(`${baseUrl}/auth/me`, { headers: { cookie: `nebulis_session=${session}` } });
    expect(((await me.json()) as { data: { id: string } }).data.id).toBe(alice.id);
  });

  it('callback answers 200 meta-refresh, not 302', async () => {
    configure();
    const alice = await registerUser('alice-local', 'password1');
    linkIdentity(alice.id, idp.issuer, 'sub-1', '');
    const { callback } = await signIn('/auth/oidc/start');
    expect(callback.status).toBe(200);
    expect(callback.headers.get('content-type')).toMatch(/text\/html/);
    expect(callback.headers.get('cache-control')).toMatch(/no-store/);
    expect(refreshTarget(await callback.text())).toBe('/');
  });

  it('rejects callback without binding cookie', async () => {
    configure();
    const alice = await registerUser('alice-local', 'password1');
    linkIdentity(alice.id, idp.issuer, 'sub-1', '');
    const { callback } = await signIn('/auth/oidc/start', { dropBinding: true });
    expect(cookieFrom(callback, 'nebulis_session')).toBeNull();
    expect(refreshTarget(await callback.text())).toBe('/?oidcError=state_mismatch');
  });

  it('rejects replayed state', async () => {
    configure();
    const alice = await registerUser('alice-local', 'password1');
    linkIdentity(alice.id, idp.issuer, 'sub-1', '');
    const { callback, callbackUrl, binding } = await signIn('/auth/oidc/start');
    expect(callback.status).toBe(200);
    const again = await fetch(callbackUrl, { redirect: 'manual', headers: { cookie: `nebulis_oidc_tx=${binding}` } });
    expect(cookieFrom(again, 'nebulis_session')).toBeNull();
    expect(refreshTarget(await again.text())).toBe('/?oidcError=state_mismatch');
  });

  it('a provider error comes back as provider_error', async () => {
    configure();
    const res = await fetch(`${baseUrl}/auth/oidc/callback?error=access_denied&state=x`, { redirect: 'manual' });
    expect(refreshTarget(await res.text())).toBe('/?oidcError=provider_error');
  });

  it('does not match by email', async () => {
    configure();
    await createUser({ username: 'alice', email: 'alice@example.com' });
    idp.setClaims({ sub: 'new-sub', email: 'alice@example.com' });
    const { callback } = await signIn('/auth/oidc/start');
    expect(cookieFrom(callback, 'nebulis_session')).toBeNull();
    expect(refreshTarget(await callback.text())).toBe('/?oidcError=not_linked');
    expect(findUserIdByIdentity(idp.issuer, 'new-sub')).toBeUndefined();
  });

  it('auto-create makes a viewer', async () => {
    configure({ autoCreate: true });
    const existing = await createUser({ username: 'alice', email: 'alice@example.com' });
    idp.setClaims({ sub: 'new-sub', email: 'alice@example.com', preferred_username: 'alice' });
    const { callback } = await signIn('/auth/oidc/start');
    expect(cookieFrom(callback, 'nebulis_session')).toBeTruthy();
    const newId = findUserIdByIdentity(idp.issuer, 'new-sub')!;
    expect(newId).toBeTruthy();
    expect(newId).not.toBe(existing.id);
    const row = db.prepare('SELECT username, role, email FROM users WHERE id = ?').get(newId) as { username: string; role: string; email: string };
    expect(row).toEqual({ username: 'alice-2', role: 'viewer', email: '' });
  });

  it('link attaches identity to the signed-in user', async () => {
    configure();
    const bob = await registerUser('bob', 'password1');
    const { callback } = await signIn('/auth/oidc/link', { headers: { cookie: `nebulis_session=${bob.token}` } });
    expect(refreshTarget(await callback.text())).toBe('/settings?tab=account&section=sso&oidcLinked=1');
    expect(findUserIdByIdentity(idp.issuer, 'sub-1')).toBe(bob.id);
  });

  it('link requires a signed-in user', async () => {
    configure();
    await registerUser('bob', 'password1');
    const res = await fetch(`${baseUrl}/auth/oidc/link`, { redirect: 'manual' });
    expect(res.status).toBe(401);
  });

  it('link refuses identity owned by another user', async () => {
    configure();
    const alice = await registerUser('alice-local', 'password1');
    const bob = await createUser({ username: 'bob', email: '' });
    linkIdentity(alice.id, idp.issuer, 'sub-1', '');
    const { callback } = await signIn('/auth/oidc/link', { headers: { cookie: `nebulis_session=${bob.token}` } });
    expect(refreshTarget(await callback.text())).toBe('/settings?tab=account&section=sso&oidcError=already_linked');
    expect(findUserIdByIdentity(idp.issuer, 'sub-1')).toBe(alice.id);
  });

  it('native: exchange returns a device token only with the right verifier', async () => {
    configure();
    const alice = await registerUser('alice-local', 'password1');
    linkIdentity(alice.id, idp.issuer, 'sub-1', '');
    const verifier = 'v'.repeat(50);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const code = await nativeCode(challenge);
    expect(code).toBeTruthy();

    // The code alone must not be redeemable through the ordinary pairing poll.
    const poll = await fetch(`${baseUrl}/pair/poll?deviceCode=${encodeURIComponent(code)}`);
    expect(((await poll.json()) as { data: { status: string } }).data.status).not.toBe('approved');

    const post = (body: unknown) => fetch(`${baseUrl}/auth/oidc/native/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const wrong = await post({ code, codeVerifier: 'w'.repeat(50) });
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { error: { code: string } }).error.code).toBe('INVALID_GRANT');

    // A wrong verifier burns the code: a stolen code cannot be retried with guesses, and the real app starts over.
    const right = await post({ code, codeVerifier: verifier });
    expect(right.status).toBe(400);

    const code2 = await nativeCode(challenge);
    const ok = await post({ code: code2, codeVerifier: verifier });
    expect(ok.status).toBe(200);
    const data = ((await ok.json()) as { data: { token: string; deviceId: string; user: { id: string } } }).data;
    expect(data.token).toBeTruthy();
    expect(data.user.id).toBe(alice.id);
    const device = db.prepare('SELECT name FROM connectedDevices WHERE id = ?').get(data.deviceId) as { name: string };
    expect(device.name).toBe('My Phone');
    const replay = await post({ code: code2, codeVerifier: verifier });
    expect(replay.status).toBe(400);
  });

  it('native: exchange refuses an ordinary QR pairing code and leaves it usable', async () => {
    const alice = await registerUser('alice-local', 'password1');
    const { startApprovedPairing, pollPairing } = await import('../../server/lib/devicePairing');
    const { deviceCode } = startApprovedPairing(alice.id, 'Phone');
    const res = await fetch(`${baseUrl}/auth/oidc/native/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: deviceCode, codeVerifier: 'v'.repeat(50) }),
    });
    expect(res.status).toBe(400);
    expect(pollPairing(deviceCode).status).toBe('approved');
  });

  it('native: start requires a valid challenge', async () => {
    configure();
    const res = await fetch(`${baseUrl}/auth/oidc/start?mode=native&challenge=short`, { redirect: 'manual' });
    expect(res.status).toBe(400);
  });

  it('native: an unlinked identity comes back to the app as an error', async () => {
    configure();
    await registerUser('alice-local', 'password1');
    const challenge = createHash('sha256').update('v'.repeat(50)).digest('base64url');
    const { callback } = await signIn(`/auth/oidc/start?mode=native&challenge=${challenge}`);
    expect(callback.headers.get('location')).toBe('nebulis://oidc?error=not_linked');
  });

  it('settings GET never returns the secret', async () => {
    configure();
    const admin = await registerUser('admin', 'password1');
    const res = await fetch(`${baseUrl}/auth/oidc/settings`, { headers: { authorization: `Bearer ${admin.token}` } });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(idp.clientSecret);
    expect(JSON.parse(text).data).toMatchObject({ hasClientSecret: true, clientId: idp.clientId });
  });

  it('settings PUT requires admin and saves', async () => {
    const admin = await registerUser('admin', 'password1');
    (await import('../../server/lib/auth')).updateUserProfile(admin.id, 'Admin', 'admin@example.com');
    const viewer = await createUser({ username: 'viewer', email: '' });
    const body = {
      enabled: true,
      issuerUrl: idp.issuer,
      clientId: idp.clientId,
      clientSecret: idp.clientSecret,
      publicBaseUrl: 'https://n.example.com',
      buttonLabel: 'Test IdP',
      scopes: 'openid profile email',
      autoCreate: false,
      matchByEmail: true,
    };
    const put = (token: string, b: unknown) => fetch(`${baseUrl}/auth/oidc/settings`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(b),
    });
    expect((await put(viewer.token, body)).status).toBe(403);
    expect((await put(admin.token, { ...body, issuerUrl: '' })).status).toBe(422);
    const ok = await put(admin.token, body);
    expect(ok.status).toBe(200);
    const test = await fetch(`${baseUrl}/auth/oidc/settings/test`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, clientSecret: undefined }),
    });
    expect(((await test.json()) as { data: { ok: boolean } }).data.ok).toBe(true);
  });

  it('identities: list and unlink my own', async () => {
    configure();
    const bob = await registerUser('bob', 'password1');
    const r = linkIdentity(bob.id, idp.issuer, 'sub-1', 'bob@example.com');
    if (!r.ok) throw new Error('link');
    const auth = { authorization: `Bearer ${bob.token}` };
    const list = await fetch(`${baseUrl}/auth/oidc/identities`, { headers: auth });
    expect(((await list.json()) as { data: unknown[] }).data).toHaveLength(1);
    const del = await fetch(`${baseUrl}/auth/oidc/identities/${r.id}`, { method: 'DELETE', headers: auth });
    expect(del.status).toBe(200);
    expect(findUserIdByIdentity(idp.issuer, 'sub-1')).toBeUndefined();
    const missing = await fetch(`${baseUrl}/auth/oidc/identities/${r.id}`, { method: 'DELETE', headers: auth });
    expect(missing.status).toBe(404);
  });

  it('identities: a personal API key cannot list or unlink', async () => {
    configure();
    const bob = await registerUser('bob', 'password1');
    const r = linkIdentity(bob.id, idp.issuer, 'sub-1', '');
    if (!r.ok) throw new Error('link');
    const { createApiKeyForUser } = await import('../../server/lib/auth');
    const { apiKey: key } = createApiKeyForUser(bob.id, 'script');
    const auth = { authorization: `Bearer ${key}` };
    expect((await fetch(`${baseUrl}/auth/oidc/identities`, { headers: auth })).status).toBe(401);
    expect((await fetch(`${baseUrl}/auth/oidc/identities/${r.id}`, { method: 'DELETE', headers: auth })).status).toBe(401);
    expect(findUserIdByIdentity(idp.issuer, 'sub-1')).toBe(bob.id);
  });

  it('review: an issuer with a trailing slash (Authentik) works end to end', async () => {
    const authentik = await startFakeOidcProvider({ sub: 'ak-1' }, { issuerPath: '/application/o/nebulis/' });
    try {
      expect(authentik.issuer.endsWith('/application/o/nebulis/')).toBe(true);
      configure({ issuerUrl: authentik.issuer, clientId: authentik.clientId, clientSecret: authentik.clientSecret });
      const alice = await registerUser('alice-local', 'password1');
      linkIdentity(alice.id, authentik.issuer, 'ak-1', '');
      const start = await fetch(`${baseUrl}/auth/oidc/start`, { redirect: 'manual' });
      expect(start.headers.get('location')!.startsWith(`${authentik.issuer.replace(/\/$/, '')}/authorize`)).toBe(true);
      const binding = cookieFrom(start, 'nebulis_oidc_tx');
      const toIdp = await fetch(start.headers.get('location')!, { redirect: 'manual' });
      const back = new URL(toIdp.headers.get('location')!);
      const cb = await fetch(`${baseUrl}/auth/oidc/callback${back.search}`, { redirect: 'manual', headers: { cookie: `nebulis_oidc_tx=${binding}` } });
      expect(cookieFrom(cb, 'nebulis_session')).toBeTruthy();
    } finally {
      await authentik.close();
    }
  });

  it('review: linking always asks the provider to sign in again', async () => {
    configure();
    const bob = await registerUser('bob', 'password1');
    await signIn('/auth/oidc/link', { headers: { cookie: `nebulis_session=${bob.token}` } });
    expect(idp.lastAuthorize().prompt).toBe('login');
    await signIn('/auth/oidc/start');
    expect(idp.lastAuthorize().prompt).toBeUndefined();
  });

  it('review: an app sign-in waits for the person to confirm in the browser', async () => {
    configure();
    const alice = await registerUser('alice-local', 'password1');
    linkIdentity(alice.id, idp.issuer, 'sub-1', '');
    const challenge = createHash('sha256').update('v'.repeat(50)).digest('base64url');
    const { callback } = await signIn(`/auth/oidc/start?mode=native&challenge=${challenge}&deviceName=Kitchen%20iPad`);
    expect(callback.status).toBe(200);
    const html = await callback.text();
    expect(html).toContain('Kitchen iPad');
    expect(html).toContain('alice-local');
    expect(db.prepare('SELECT COUNT(*) AS c FROM devicePairings WHERE pkceChallenge IS NOT NULL').get()).toEqual({ c: 0 });
    const confirmId = html.match(/name="confirmId" value="([^"]+)"/)![1];
    const confirmCookie = cookieFrom(callback, 'nebulis_oidc_confirm')!;
    // Without the browser's cookie the confirmation is refused.
    const forged = await fetch(`${baseUrl}/auth/oidc/native/confirm`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `confirmId=${encodeURIComponent(confirmId)}`,
    });
    expect(forged.headers.get('location') ?? '').not.toMatch(/code=/);
    const { callback: cb2 } = await signIn(`/auth/oidc/start?mode=native&challenge=${challenge}&deviceName=Kitchen%20iPad`);
    const html2 = await cb2.text();
    const id2 = html2.match(/name="confirmId" value="([^"]+)"/)![1];
    const ok = await fetch(`${baseUrl}/auth/oidc/native/confirm`, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `nebulis_oidc_confirm=${cookieFrom(cb2, 'nebulis_oidc_confirm')}` },
      body: `confirmId=${encodeURIComponent(id2)}`,
    });
    expect(ok.status).toBe(302);
    expect(ok.headers.get('location')).toMatch(/^nebulis:\/\/oidc\?code=/);
    void confirmCookie;
  });

  it('review: an account with no password cannot unlink its only sign-in', async () => {
    configure({ autoCreate: true });
    const { callback } = await signIn('/auth/oidc/start');
    const session = cookieFrom(callback, 'nebulis_session')!;
    const auth = { cookie: `nebulis_session=${session}` };
    const list = await fetch(`${baseUrl}/auth/oidc/identities`, { headers: auth });
    const [identity] = ((await list.json()) as { data: Array<{ id: string }> }).data;
    const del = await fetch(`${baseUrl}/auth/oidc/identities/${identity.id}`, { method: 'DELETE', headers: auth });
    expect(del.status).toBe(409);
    expect(((await del.json()) as { error: { code: string } }).error.code).toBe('LAST_SIGN_IN');
    expect(findUserIdByIdentity(idp.issuer, 'sub-1')).toBeTruthy();
  });

  it('follow-up 1: cancels and provider errors do not lock out password sign-in', async () => {
    configure();
    for (let i = 0; i < 12; i++) {
      await fetch(`${baseUrl}/auth/oidc/callback?error=access_denied&state=x`, { redirect: 'manual' });
    }
    const login = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'nobody', password: 'wrong-pass' }),
    });
    expect(login.status).not.toBe(429);
  });

  it('follow-up 1: replayed or forged attempts still count toward the lockout', async () => {
    configure();
    for (let i = 0; i < 10; i++) {
      await fetch(`${baseUrl}/auth/oidc/callback?code=x&state=forged-${i}`, { redirect: 'manual', headers: { cookie: 'nebulis_oidc_tx=forged' } });
    }
    const res = await fetch(`${baseUrl}/auth/oidc/callback?code=x&state=one-more`, { redirect: 'manual' });
    expect(res.status).toBe(429);
  });

  it('follow-up 3: the system log carries no provider email and a bounded provider error', async () => {
    configure();
    await registerUser('alice-local', 'password1');
    idp.setClaims({ sub: 'unlinked', email: 'secret-person@example.com' });
    await signIn('/auth/oidc/start');
    await fetch(`${baseUrl}/auth/oidc/callback?error=${'e'.repeat(500)}&state=x`, { redirect: 'manual' });
    const rows = db.prepare("SELECT metadata FROM systemLog WHERE event = 'oidc_failed'").all() as Array<{ metadata: string | null }>;
    const all = rows.map((r) => r.metadata ?? '').join('\n');
    expect(all).not.toContain('secret-person@example.com');
    expect(all).not.toContain('e'.repeat(100));
    expect(all).toContain('not_linked');
  });

  it('follow-up 4: a paired device token cannot link, list or unlink sign-ins', async () => {
    configure();
    const bob = await registerUser('bob', 'password1');
    const r = linkIdentity(bob.id, idp.issuer, 'sub-1', '');
    if (!r.ok) throw new Error('link');
    const { startApprovedPairing, pollPairing } = await import('../../server/lib/devicePairing');
    const polled = pollPairing(startApprovedPairing(bob.id, 'TV').deviceCode);
    if (polled.status !== 'approved') throw new Error('pair');
    const auth = { authorization: `Bearer ${polled.token}` };
    expect((await fetch(`${baseUrl}/auth/oidc/link`, { headers: auth, redirect: 'manual' })).status).toBe(401);
    expect((await fetch(`${baseUrl}/auth/oidc/identities`, { headers: auth })).status).toBe(401);
    expect((await fetch(`${baseUrl}/auth/oidc/identities/${r.id}`, { method: 'DELETE', headers: auth })).status).toBe(401);
    expect(findUserIdByIdentity(idp.issuer, 'sub-1')).toBe(bob.id);
  });

  it('follow-up 5: /start opened on another address first moves to the configured one, once', async () => {
    configure({ publicBaseUrl: 'http://nebulis.lan:3002' });
    const res = await fetch(`${baseUrl}/auth/oidc/start?returnTo=%2Fnights`, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('http://nebulis.lan:3002/api/v1/auth/oidc/start?returnTo=%2Fnights&hop=1');
    expect(cookieFrom(res, 'nebulis_oidc_tx')).toBeNull();
    // Arriving with hop=1 never redirects again (a proxy that rewrites Host must not cause a loop).
    const again = await fetch(`${baseUrl}/auth/oidc/start?returnTo=%2Fnights&hop=1`, { redirect: 'manual' });
    expect(again.headers.get('location')!.startsWith(`${idp.issuer}/authorize`)).toBe(true);
  });

  it('follow-up 5: link opened on another address moves too', async () => {
    configure({ publicBaseUrl: 'http://nebulis.lan:3002' });
    const bob = await registerUser('bob', 'password1');
    const cookie = { cookie: `nebulis_session=${bob.token}` };
    // The page says which address the browser is on; it is not the same as the configured one.
    const res = await fetch(`${baseUrl}/auth/oidc/link?from=${encodeURIComponent('http://127.0.0.1:3002')}`, { redirect: 'manual', headers: cookie });
    expect(res.headers.get('location')).toBe('http://nebulis.lan:3002/settings?tab=account&section=sso&oidcError=wrong_address');
  });

  it('follow-up 5: link behind a proxy that rewrites Host still works when the browser is on the configured address', async () => {
    // Vite and nginx send the upstream's Host (here 127.0.0.1:<port>), not the address the browser used.
    configure({ publicBaseUrl: 'http://nebulis.lan:3002' });
    const bob = await registerUser('bob', 'password1');
    const cookie = { cookie: `nebulis_session=${bob.token}` };
    const res = await fetch(`${baseUrl}/auth/oidc/link?from=${encodeURIComponent('http://nebulis.lan:3002')}`, { redirect: 'manual', headers: cookie });
    expect(res.headers.get('location')!.startsWith(`${idp.issuer}/authorize`)).toBe(true);
    // And with no hint at all it also proceeds (nothing to compare against), rather than dead-ending.
    const bare = await fetch(`${baseUrl}/auth/oidc/link`, { redirect: 'manual', headers: cookie });
    expect(bare.headers.get('location')!.startsWith(`${idp.issuer}/authorize`)).toBe(true);
  });

  it('email match: a verified email signs in the account that has it, and links it for next time', async () => {
    configure({ matchByEmail: true });
    const alice = await createUser({ username: 'alice', email: 'Alice@Example.com' });
    const { callback } = await signIn('/auth/oidc/start');
    expect(cookieFrom(callback, 'nebulis_session')).toBeTruthy();
    expect(findUserIdByIdentity(idp.issuer, 'sub-1')).toBe(alice.id);
    // From now on the link decides, so a changed email at the provider cannot move the sign-in to another account.
    await createUser({ username: 'mallory', email: 'new-address@example.com' });
    idp.setClaims({ email: 'new-address@example.com' });
    const again = await signIn('/auth/oidc/start');
    const session = cookieFrom(again.callback, 'nebulis_session')!;
    const me = await fetch(`${baseUrl}/auth/me`, { headers: { cookie: `nebulis_session=${session}` } });
    expect(((await me.json()) as { data: { id: string } }).data.id).toBe(alice.id);
  });

  it('email match: an email the provider has not verified does not sign anyone in', async () => {
    configure({ matchByEmail: true });
    await createUser({ username: 'alice', email: 'alice@example.com' });
    idp.setClaims({ email_verified: false });
    const { callback } = await signIn('/auth/oidc/start');
    expect(cookieFrom(callback, 'nebulis_session')).toBeNull();
    expect(refreshTarget(await callback.text())).toBe('/?oidcError=not_linked');
    idp.setClaims({ email_verified: true });
  });

  it('email match: off means off', async () => {
    configure({ matchByEmail: false });
    await createUser({ username: 'alice', email: 'alice@example.com' });
    const { callback } = await signIn('/auth/oidc/start');
    expect(cookieFrom(callback, 'nebulis_session')).toBeNull();
  });

  it('email match: an administrator account matches by verified email like any other, with no extra step', async () => {
    configure({ matchByEmail: true });
    const admin = await registerUser('theadmin', 'password1');
    const { updateUserProfile } = await import('../../server/lib/auth');
    updateUserProfile(admin.id, 'The Admin', 'alice@example.com');
    const { callback } = await signIn('/auth/oidc/start');
    expect(cookieFrom(callback, 'nebulis_session')).toBeTruthy();
    expect(refreshTarget(await callback.text())).toBe('/');
    expect(findUserIdByIdentity(idp.issuer, 'sub-1')).toBe(admin.id);
  });

  it('turning on single sign-on with email matching needs an email on your own account', async () => {
    const admin = await registerUser('theadmin', 'password1');
    const { updateUserProfile } = await import('../../server/lib/auth');
    const body = {
      enabled: true, issuerUrl: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret,
      publicBaseUrl: 'https://n.example.com', buttonLabel: 'Test IdP', scopes: 'openid profile email', autoCreate: false, matchByEmail: true,
    };
    const put = (b: unknown) => fetch(`${baseUrl}/auth/oidc/settings`, {
      method: 'PUT', headers: { authorization: `Bearer ${admin.token}`, 'content-type': 'application/json' }, body: JSON.stringify(b),
    });
    const refused = await put(body);
    expect(refused.status).toBe(422);
    expect(((await refused.json()) as { error: { code: string; message: string } }).error).toMatchObject({ code: 'EMAIL_REQUIRED' });
    expect(db.prepare('SELECT COUNT(*) AS c FROM oidcConfig').get()).toEqual({ c: 0 });
    // Not needed when email matching is off, or when single sign-on stays off.
    expect((await put({ ...body, matchByEmail: false })).status).toBe(200);
    expect((await put({ ...body, enabled: false })).status).toBe(200);
    updateUserProfile(admin.id, 'The Admin', 'admin@example.com');
    expect((await put(body)).status).toBe(200);
  });

  it('email match: no email from the provider never matches an account that has none', async () => {
    configure({ matchByEmail: true });
    await createUser({ username: 'noemail', email: '' });
    idp.setClaims({ email: undefined });
    const { callback } = await signIn('/auth/oidc/start');
    expect(cookieFrom(callback, 'nebulis_session')).toBeNull();
    expect(refreshTarget(await callback.text())).toBe('/?oidcError=not_linked');
  });

  it('email match: two accounts with the same email (old data) match nobody', async () => {
    configure({ matchByEmail: true });
    db.prepare('DROP INDEX IF EXISTS idx_users_email_unique').run();
    try {
      await createUser({ username: 'alice', email: 'alice@example.com' });
      const second = await createUser({ username: 'alice2', email: '' });
      db.prepare('UPDATE users SET email = ? WHERE id = ?').run('alice@example.com', second.id);
      const { callback } = await signIn('/auth/oidc/start');
      expect(cookieFrom(callback, 'nebulis_session')).toBeNull();
    } finally {
      db.prepare('DELETE FROM users').run();
      db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(email COLLATE NOCASE) WHERE email != \'\'').run();
    }
  });

  it('email match: an account already linked to this provider is not taken by a different person with the same email', async () => {
    configure({ matchByEmail: true });
    const alice = await createUser({ username: 'alice', email: 'alice@example.com' });
    linkIdentity(alice.id, idp.issuer, 'original-sub', 'alice@example.com');
    const { callback } = await signIn('/auth/oidc/start');
    expect(cookieFrom(callback, 'nebulis_session')).toBeNull();
    expect(findUserIdByIdentity(idp.issuer, 'sub-1')).toBeUndefined();
  });

  it('settings view reports the email switch and how many accounts have no email', async () => {
    configure({ matchByEmail: true });
    const admin = await registerUser('admin', 'password1');
    await createUser({ username: 'noemail1', email: '' });
    await createUser({ username: 'noemail2', email: '' });
    const res = await fetch(`${baseUrl}/auth/oidc/settings`, { headers: { authorization: `Bearer ${admin.token}` } });
    expect(((await res.json()) as { data: unknown }).data).toMatchObject({ matchByEmail: true, accountsWithoutEmail: 3 });
  });

  it('status exposes oidc.enabled and label', async () => {
    let res = await fetch(`${baseUrl}/auth/status`);
    expect(((await res.json()) as { data: { oidc: unknown } }).data.oidc).toEqual({ enabled: false, label: 'Single sign-on' });
    configure();
    res = await fetch(`${baseUrl}/auth/status`);
    expect(((await res.json()) as { data: { oidc: unknown } }).data.oidc).toEqual({ enabled: true, label: 'Test IdP' });
  });
});
