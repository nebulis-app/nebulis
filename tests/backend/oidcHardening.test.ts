/**
 * Single sign-on hardening, from the 2026-11-27 security review: lock-out after a password reset or unlink, email matching,
 * ID token signatures, client authentication, UserInfo claims, rate-limit counting, cookies and the app confirm page's CSP.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { createHash } from 'crypto';
import express from 'express';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { apiAuth } from '../../server/middleware/auth';
import { authRouter } from '../../server/routes/auth';
import { oidcRouter } from '../../server/routes/oidc';
import { registerUser, createUser } from './helpers/oidcUsers';
import { getOidcConfig, getOidcConfigForAdmin, isEmailMatchAllowed, saveOidcConfig } from '../../server/lib/oidc/config';
import { linkIdentity, listIdentities, unlinkIdentity, findUserIdByIdentity } from '../../server/lib/oidc/identities';
import { buildAuthorizationUrl, exchangeCode, resetDiscoveryCache, testDiscovery } from '../../server/lib/oidc/client';
import { consumeTx, createTx } from '../../server/lib/oidc/transactions';
import {
  createApiKeyForUser, createOidcUser, getUserById, updateUserPassword, updateUserProfile, updateUserRole, verifyApiKey,
} from '../../server/lib/auth';
import { startFakeOidcProvider, type FakeOidcProvider } from '../helpers/fakeOidcProvider';
import db from '../../server/lib/db';
import { clearAuthRateLimits } from '../../server/middleware/authRateLimit';

let server: http.Server;
let baseUrl: string;
let idp: FakeOidcProvider;

beforeAll(async () => {
  idp = await startFakeOidcProvider();
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use(apiAuth);
  app.use('/auth/oidc', oidcRouter);
  app.use('/auth', authRouter);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await idp.close();
});

beforeEach(() => {
  clearAuthRateLimits();
  db.prepare('DELETE FROM users').run();
  db.prepare('DELETE FROM userIdentities').run();
  db.prepare('DELETE FROM userIdentityBlocks').run();
  db.prepare('DELETE FROM userApiKeys').run();
  db.prepare('DELETE FROM oidcConfig').run();
  idp.setClaims({ sub: 'sub-1', email: 'alice@example.com', email_verified: true, preferred_username: 'alice', name: 'Alice', auth_time: undefined });
  resetDiscoveryCache();
});

type Settings = Parameters<typeof saveOidcConfig>[0];

function configure(overrides: Partial<Settings> = {}, provider: FakeOidcProvider = idp): void {
  saveOidcConfig({
    enabled: true,
    issuerUrl: provider.issuer,
    clientId: provider.clientId,
    clientSecret: provider.clientSecret,
    publicBaseUrl: `${baseUrl}/__public`,
    buttonLabel: 'Test IdP',
    scopes: 'openid profile email',
    autoCreate: false,
    matchByEmail: false,
    ...overrides,
  });
  resetDiscoveryCache();
}

function cookieFrom(res: Response, name: string): string | null {
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const at = pair.indexOf('=');
    if (pair.slice(0, at) === name) return pair.slice(at + 1);
  }
  return null;
}

async function signIn(startPath = '/auth/oidc/start', headers: Record<string, string> = {}): Promise<Response> {
  const start = await fetch(`${baseUrl}${startPath}`, { redirect: 'manual', headers });
  const binding = cookieFrom(start, 'nebulis_oidc_tx');
  const toIdp = await fetch(start.headers.get('location')!, { redirect: 'manual' });
  const back = new URL(toIdp.headers.get('location')!);
  return fetch(`${baseUrl}/auth/oidc/callback${back.search}`, { redirect: 'manual', headers: { cookie: `nebulis_oidc_tx=${binding}` } });
}

const signedIn = (res: Response): boolean => !!cookieFrom(res, 'nebulis_session');

async function adminWithEmail(): Promise<{ id: string; token: string }> {
  const admin = await registerUser('boss', 'password1');
  updateUserProfile(admin.id, 'Boss', 'alice@example.com');
  return admin;
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe('lock-out', () => {
  it('a password reset removes linked sign-ins and API keys, and email matching does not bring the sign-in back', async () => {
    const admin = await adminWithEmail();
    configure({ matchByEmail: true });
    expect(signedIn(await signIn())).toBe(true);
    const { apiKey } = createApiKeyForUser(admin.id, 'script');
    await updateUserPassword(admin.id, 'brandnewpw');
    expect(listIdentities(admin.id)).toHaveLength(0);
    expect(verifyApiKey(apiKey)).toBeNull();
    expect(signedIn(await signIn())).toBe(false);
  });

  it('a first password on a single sign-on account keeps its link and keys', async () => {
    const user = createOidcUser({ preferredUsername: 'sso' }, 'viewer');
    linkIdentity(user.id, idp.issuer, 'sub-1', '');
    const { apiKey } = createApiKeyForUser(user.id, 'script');
    await updateUserPassword(user.id, 'firstpassword');
    expect(listIdentities(user.id)).toHaveLength(1);
    expect(verifyApiKey(apiKey)).not.toBeNull();
  });

  it('an unlinked sign-in is not relinked by email or given a new account, until linked by hand', async () => {
    const admin = await adminWithEmail();
    configure({ matchByEmail: true, autoCreate: true });
    expect(signedIn(await signIn())).toBe(true);
    unlinkIdentity(admin.id, listIdentities(admin.id)[0].id);
    expect(signedIn(await signIn())).toBe(false);
    expect(findUserIdByIdentity(idp.issuer, 'sub-1')).toBeUndefined();
    await signIn('/auth/oidc/link', { cookie: `nebulis_session=${admin.token}` });
    expect(findUserIdByIdentity(idp.issuer, 'sub-1')).toBe(admin.id);
    expect(signedIn(await signIn())).toBe(true);
  });

  it('an admin can see and remove another account\'s linked sign-ins; a viewer cannot', async () => {
    const admin = await registerUser('boss', 'password1');
    const viewer = await createUser({ username: 'viewer', email: '' });
    const linked = linkIdentity(viewer.id, idp.issuer, 'sub-9', 'v@example.com');
    if (!linked.ok) throw new Error('link');
    const list = await fetch(`${baseUrl}/auth/users/${viewer.id}/identities`, { headers: bearer(admin.token) });
    expect(((await list.json()) as { data: unknown[] }).data).toHaveLength(1);
    expect((await fetch(`${baseUrl}/auth/users/${admin.id}/identities`, { headers: bearer(viewer.token) })).status).toBe(403);
    expect((await fetch(`${baseUrl}/auth/users/${viewer.id}/identities/${linked.id}`, { method: 'DELETE', headers: bearer(viewer.token) })).status).toBe(403);
    expect((await fetch(`${baseUrl}/auth/users/${viewer.id}/identities/${linked.id}`, { method: 'DELETE', headers: bearer(admin.token) })).status).toBe(200);
    expect(listIdentities(viewer.id)).toHaveLength(0);
    expect((await fetch(`${baseUrl}/auth/users/${viewer.id}/identities/${linked.id}`, { method: 'DELETE', headers: bearer(admin.token) })).status).toBe(404);
  });

  it('keeps one administrator who has a password', async () => {
    const admin = await registerUser('boss', 'password1');
    const sso = createOidcUser({ preferredUsername: 'sso' }, 'viewer');
    updateUserRole(sso.id, 'admin');
    const del = await fetch(`${baseUrl}/auth/users/${admin.id}`, { method: 'DELETE', headers: bearer(admin.token) });
    expect(del.status).toBe(400);
    const demote = await fetch(`${baseUrl}/auth/users/${admin.id}/role`, {
      method: 'PUT', headers: { ...bearer(admin.token), 'content-type': 'application/json' }, body: JSON.stringify({ role: 'viewer' }),
    });
    expect(demote.status).toBe(400);
    expect(getUserById(admin.id)?.role).toBe('admin');
    // The single sign-on administrator can still be removed.
    expect((await fetch(`${baseUrl}/auth/users/${sso.id}`, { method: 'DELETE', headers: bearer(admin.token) })).status).toBe(200);
  });
});

describe('email matching', () => {
  it('is off until an admin turns it on', () => {
    expect(getOidcConfig().matchByEmail).toBe(false);
  });

  it('is only allowed over https, or plain http on this machine', () => {
    expect(isEmailMatchAllowed('https://auth.example.com')).toBe(true);
    expect(isEmailMatchAllowed('http://127.0.0.1:9000/o/x/')).toBe(true);
    expect(isEmailMatchAllowed('http://localhost:9000')).toBe(true);
    expect(isEmailMatchAllowed('http://192.168.1.5:9000')).toBe(false);
    expect(isEmailMatchAllowed('HTTP://auth.lan')).toBe(false);
  });

  it('stores an email on a new account only when the provider verified it', () => {
    expect(createOidcUser({ preferredUsername: 'a', email: 'x@example.com', emailVerified: false }, 'viewer').email).toBe('');
    expect(createOidcUser({ preferredUsername: 'b', email: 'y@example.com' }, 'viewer').email).toBe('');
    expect(createOidcUser({ preferredUsername: 'c', email: 'z@example.com', emailVerified: true }, 'viewer').email).toBe('z@example.com');
  });

  it('the admin view counts accounts that only single sign-on can get into', async () => {
    await registerUser('boss', 'password1');
    const sso = createOidcUser({ preferredUsername: 'sso' }, 'viewer');
    linkIdentity(sso.id, idp.issuer, 'sub-1', '');
    expect(getOidcConfigForAdmin().ssoOnlyAccounts).toBe(1);
  });
});

describe('provider compatibility and token checks', () => {
  it('refuses an ID token signed with a key the provider does not publish', async () => {
    configure({ autoCreate: true });
    idp.signNextWithForeignKey();
    expect(signedIn(await signIn())).toBe(false);
  });

  async function exchangeWith(provider: FakeOidcProvider) {
    configure({}, provider);
    const cfg = getOidcConfig();
    const tx = createTx({ mode: 'login', returnTo: '/' });
    const url = await buildAuthorizationUrl(cfg, tx);
    const res = await fetch(url, { redirect: 'manual' });
    return exchangeCode(cfg, new URL(res.headers.get('location')!), tx);
  }

  it('authenticates with client_secret_post, and falls back to basic when the provider refuses it', async () => {
    for (const [methods, expected] of [[['client_secret_basic'], 'basic'], [['client_secret_post'], 'post'], [['client_secret_basic', 'client_secret_post'], 'post']] as const) {
      const provider = await startFakeOidcProvider({}, { authMethods: [...methods] });
      try {
        await exchangeWith(provider);
        expect(provider.lastTokenAuth()).toBe(expected);
      } finally {
        await provider.close();
      }
    }
  });

  it('reads email and username from UserInfo when the ID token has none', async () => {
    const provider = await startFakeOidcProvider({ sub: 'au-1', email: 'alice@example.com', email_verified: true, preferred_username: 'alice' }, { claimsAtUserinfo: true });
    try {
      expect(await exchangeWith(provider)).toMatchObject({ subject: 'au-1', email: 'alice@example.com', emailVerified: true, preferredUsername: 'alice' });
    } finally {
      await provider.close();
    }
  });

  it('Test connection asks the provider every time', async () => {
    const provider = await startFakeOidcProvider();
    const input = { issuerUrl: provider.issuer, clientId: 'x', clientSecret: 'y' };
    expect((await testDiscovery(input)).ok).toBe(true);
    await provider.close();
    expect((await testDiscovery(input)).ok).toBe(false);
  });

  it('refuses to link when the provider says the person signed in long before the link started', async () => {
    const admin = await registerUser('boss', 'password1');
    configure();
    idp.setClaims({ auth_time: Math.floor(Date.now() / 1000) - 3600 });
    await signIn('/auth/oidc/link', { cookie: `nebulis_session=${admin.token}` });
    expect(listIdentities(admin.id)).toHaveLength(0);
    idp.setClaims({ auth_time: Math.floor(Date.now() / 1000) });
    await signIn('/auth/oidc/link', { cookie: `nebulis_session=${admin.token}` });
    expect(listIdentities(admin.id)).toHaveLength(1);
  });
});

describe('requests from elsewhere', () => {
  const login = () => fetch(`${baseUrl}/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'boss', password: 'password1' }),
  });

  it('callbacks from a browser that started nothing do not lock out sign-in', async () => {
    await registerUser('boss', 'password1');
    configure();
    for (let i = 0; i < 12; i++) await fetch(`${baseUrl}/auth/oidc/callback?state=x`, { redirect: 'manual' });
    for (let i = 0; i < 12; i++) await fetch(`${baseUrl}/auth/oidc/native/confirm`, { method: 'POST', redirect: 'manual' });
    expect((await login()).status).toBe(200);
  });

  it('a wrong state with a binding cookie still counts', async () => {
    await registerUser('boss', 'password1');
    configure();
    for (let i = 0; i < 10; i++) await fetch(`${baseUrl}/auth/oidc/callback?state=x`, { redirect: 'manual', headers: { cookie: 'nebulis_oidc_tx=nope' } });
    expect((await login()).status).toBe(429);
  });

  it('one address cannot push out the pending sign-ins of another', () => {
    const mine = createTx({ mode: 'login', returnTo: '/', ip: '10.0.0.1' });
    const flood = Array.from({ length: 1100 }, () => createTx({ mode: 'login', returnTo: '/', ip: '10.0.0.2' }));
    expect(consumeTx(mine.state, mine.bindingId)).not.toBeNull();
    expect(consumeTx(flood[0].state, flood[0].bindingId)).toBeNull();
    const last = flood[flood.length - 1];
    expect(consumeTx(last.state, last.bindingId)).not.toBeNull();
  });
});

describe('cookies and pages', () => {
  it('marks single sign-on cookies Secure when the public URL is https', async () => {
    configure({ publicBaseUrl: 'https://nebulis.example.com' });
    const start = await fetch(`${baseUrl}/auth/oidc/start?hop=1`, { redirect: 'manual' });
    expect(start.headers.getSetCookie().find((c) => c.startsWith('nebulis_oidc_tx='))).toMatch(/; Secure/i);
    const toIdp = await fetch(start.headers.get('location')!, { redirect: 'manual' });
    const back = new URL(toIdp.headers.get('location')!);
    const admin = await registerUser('boss', 'password1');
    linkIdentity(admin.id, idp.issuer, 'sub-1', '');
    const cb = await fetch(`${baseUrl}/auth/oidc/callback${back.search}`, { redirect: 'manual', headers: { cookie: `nebulis_oidc_tx=${cookieFrom(start, 'nebulis_oidc_tx')}` } });
    expect(cb.headers.getSetCookie().find((c) => c.startsWith('nebulis_session='))).toMatch(/; Secure/i);
  });

  it('moves a plain-http request to the https public URL on the same host', async () => {
    const host = new URL(baseUrl).host;
    configure({ publicBaseUrl: `https://${host}` });
    const start = await fetch(`${baseUrl}/auth/oidc/start`, { redirect: 'manual' });
    expect(start.headers.get('location')).toBe(`https://${host}/api/v1/auth/oidc/start?hop=1`);
  });

  it('lets the app confirm page redirect to the app, and nothing else new', async () => {
    const admin = await registerUser('boss', 'password1');
    linkIdentity(admin.id, idp.issuer, 'sub-1', '');
    configure();
    const challenge = createHash('sha256').update('v'.repeat(50)).digest('base64url');
    const page = await signIn(`/auth/oidc/start?mode=native&challenge=${challenge}`);
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("form-action 'self' nebulis:");
    expect(csp).toContain("default-src 'self'");
  });
});
