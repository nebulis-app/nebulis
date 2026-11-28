import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { startFakeOidcProvider, type FakeOidcProvider } from '../helpers/fakeOidcProvider';
import {
  consumeTx,
  createTx,
  sanitizeReturnTo,
  TX_TTL_MS,
} from '../../server/lib/oidc/transactions';
import { buildAuthorizationUrl, exchangeCode, resetDiscoveryCache, testDiscovery } from '../../server/lib/oidc/client';
import type { OidcConfig } from '../../server/lib/oidc/config';

describe('sanitizeReturnTo', () => {
  it('keeps same-site paths and rejects everything else', () => {
    expect(sanitizeReturnTo('/nights')).toBe('/nights');
    expect(sanitizeReturnTo('/nights?x=1#y')).toBe('/nights?x=1#y');
    for (const bad of ['//evil.com', 'https://evil.com', '/\\evil.com', '/a\r\nb', '/\t/evil.com', '/.//evil.com', '/a/..//evil.com', '/ /evil.com', '/a\\b', '/api/v1/auth/oidc/link', '/api', '/API/v1/auth/oidc/link', '/Api', '/\u0000x', 'nights', '', undefined, 42, null]) {
      expect(sanitizeReturnTo(bad)).toBe('/');
    }
  });
});

describe('OIDC transactions', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('consumeTx is single-use', () => {
    const tx = createTx({ mode: 'login', returnTo: '/' });
    expect(consumeTx(tx.state, tx.bindingId)?.state).toBe(tx.state);
    expect(consumeTx(tx.state, tx.bindingId)).toBeNull();
  });

  it('consumeTx rejects wrong bindingId and forgets the entry', () => {
    const tx = createTx({ mode: 'login', returnTo: '/' });
    expect(consumeTx(tx.state, 'wrong')).toBeNull();
    expect(consumeTx(tx.state, tx.bindingId)).toBeNull();
    const tx2 = createTx({ mode: 'login', returnTo: '/' });
    expect(consumeTx(tx2.state, null)).toBeNull();
  });

  it('consumeTx rejects expired', () => {
    vi.useFakeTimers();
    const tx = createTx({ mode: 'login', returnTo: '/' });
    vi.advanceTimersByTime(TX_TTL_MS + 1);
    expect(consumeTx(tx.state, tx.bindingId)).toBeNull();
  });

});

describe('OIDC client against a fake provider', () => {
  let idp: FakeOidcProvider;
  let cfg: OidcConfig;

  beforeAll(async () => {
    idp = await startFakeOidcProvider({ sub: 'sub-42', email: 'alice@example.com' });
    cfg = {
      enabled: true,
      issuerUrl: idp.issuer,
      clientId: idp.clientId,
      clientSecret: idp.clientSecret,
      publicBaseUrl: 'https://nebulis.example.com',
      buttonLabel: 'Test',
      scopes: 'openid profile email',
      autoCreate: false,
    };
    resetDiscoveryCache();
  });

  afterAll(async () => {
    await idp.close();
  });

  async function authorize(): Promise<{ callback: URL; tx: ReturnType<typeof createTx> }> {
    const tx = createTx({ mode: 'login', returnTo: '/' });
    const url = await buildAuthorizationUrl(cfg, tx);
    expect(url.searchParams.get('redirect_uri')).toBe('https://nebulis.example.com/api/v1/auth/oidc/callback');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe(tx.state);
    expect(url.searchParams.get('nonce')).toBe(tx.nonce);
    const res = await fetch(url, { redirect: 'manual' });
    expect(res.status).toBe(302);
    return { callback: new URL(res.headers.get('location')!), tx };
  }

  it('full code exchange against fake provider returns claims', async () => {
    const { callback, tx } = await authorize();
    const claims = await exchangeCode(cfg, callback, tx);
    expect(claims).toMatchObject({ issuer: idp.issuer, subject: 'sub-42', email: 'alice@example.com', emailVerified: true, preferredUsername: 'alice', name: 'Alice' });
  });

  it('exchangeCode rejects nonce mismatch', async () => {
    const { callback, tx } = await authorize();
    idp.overrideNextNonce('not-the-nonce');
    await expect(exchangeCode(cfg, callback, tx)).rejects.toThrow();
  });

  it('exchangeCode rejects a state that does not match the transaction', async () => {
    const { callback } = await authorize();
    const other = createTx({ mode: 'login', returnTo: '/' });
    await expect(exchangeCode(cfg, callback, other)).rejects.toThrow();
  });

  it('testDiscovery reports ok for a reachable provider and a message otherwise', async () => {
    expect(await testDiscovery(cfg)).toEqual({ ok: true, issuer: idp.issuer });
    const bad = await testDiscovery({ ...cfg, issuerUrl: 'http://127.0.0.1:1' });
    expect(bad.ok).toBe(false);
  });
});
