/**
 * A minimal OpenID provider on a real local socket, for the single sign-on tests. It serves discovery, JWKS, an authorize
 * endpoint that "signs in" at once (302 back to redirect_uri with a code), and a token endpoint that checks the client secret
 * and the PKCE verifier and returns an RS256 ID token signed with jose.
 */
import http from 'http';
import type { AddressInfo } from 'net';
import { createHash, randomBytes } from 'crypto';
import express from 'express';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

export interface FakeClaims {
  sub: string;
  email?: string;
  email_verified?: boolean;
  preferred_username?: string;
  name?: string;
  auth_time?: number;
}

export interface FakeOidcProvider {
  issuer: string;
  clientId: string;
  clientSecret: string;
  setClaims(c: Partial<FakeClaims>): void;
  /** The next ID token carries this nonce instead of the one the client sent. */
  overrideNextNonce(nonce: string): void;
  /** The next ID token is signed with a key that is not in the published JWKS. */
  signNextWithForeignKey(): void;
  /** How the most recent token request authenticated the client. */
  lastTokenAuth(): 'basic' | 'post' | null;
  /** Query of the most recent /authorize request. */
  lastAuthorize(): Record<string, string | undefined>;
  close(): Promise<void>;
}

interface PendingCode {
  nonce: string | undefined;
  codeChallenge: string;
  redirectUri: string;
  claims: FakeClaims;
}

const b64url = (buf: Buffer): string => buf.toString('base64url');

/** `issuerPath` puts the provider under a path, like Authentik's `/application/o/<slug>/` (note the trailing slash). */
export interface FakeProviderOptions {
  issuerPath?: string;
  /** Advertised and enforced client authentication methods. */
  authMethods?: ('client_secret_basic' | 'client_secret_post')[];
  /** Keep email and profile claims out of the ID token and serve them from /userinfo (Authelia 4.39 and later). */
  claimsAtUserinfo?: boolean;
}

export async function startFakeOidcProvider(initial: Partial<FakeClaims> = {}, opts: FakeProviderOptions = {}): Promise<FakeOidcProvider> {
  const authMethods = opts.authMethods ?? ['client_secret_basic', 'client_secret_post'];
  const clientId = 'nebulis-test';
  const clientSecret = 'test-secret';
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const foreign = await generateKeyPair('RS256');
  let foreignNext = false;
  let tokenAuth: 'basic' | 'post' | null = null;
  const accessTokens = new Map<string, FakeClaims>();
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  let claims: FakeClaims = { sub: 'sub-1', email: 'alice@example.com', email_verified: true, preferred_username: 'alice', name: 'Alice', ...initial };
  let nonceOverride: string | null = null;
  const codes = new Map<string, PendingCode>();
  let lastAuthorize: Record<string, string | undefined> = {};

  const app = express();
  app.use(express.urlencoded({ extended: false }));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const issuerPath = opts.issuerPath ?? '';
  const issuer = `http://127.0.0.1:${port}${issuerPath}`;
  const base = issuer.replace(/\/+$/, '');
  /** Authorization-server metadata lives at <issuer without trailing slash>/.well-known/openid-configuration. */
  const at = (p: string) => `${issuerPath.replace(/\/+$/, '')}${p}`;

  app.get(at('/.well-known/openid-configuration'), (_req, res) => {
    res.json({
      issuer,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      jwks_uri: `${base}/jwks`,
      userinfo_endpoint: `${base}/userinfo`,
      response_types_supported: ['code'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
      token_endpoint_auth_methods_supported: authMethods,
      code_challenge_methods_supported: ['S256'],
    });
  });

  app.get(at('/jwks'), (_req, res) => {
    res.json({ keys: [jwk] });
  });

  app.get(at('/authorize'), (req, res) => {
    const q = req.query as Record<string, string | undefined>;
    lastAuthorize = { ...q };
    if (q.client_id !== clientId || !q.redirect_uri || !q.code_challenge || q.code_challenge_method !== 'S256') {
      res.status(400).send('bad authorize request');
      return;
    }
    const code = b64url(randomBytes(16));
    codes.set(code, { nonce: q.nonce, codeChallenge: q.code_challenge, redirectUri: q.redirect_uri, claims: { ...claims } });
    const back = new URL(q.redirect_uri);
    back.searchParams.set('code', code);
    if (q.state) back.searchParams.set('state', q.state);
    res.redirect(302, back.toString());
  });

  app.get(at('/userinfo'), (req, res) => {
    const claimsFor = accessTokens.get((req.headers.authorization ?? '').replace(/^Bearer /i, ''));
    if (!claimsFor) {
      res.status(401).json({ error: 'invalid_token' });
      return;
    }
    res.json(claimsFor);
  });

  app.post(at('/token'), async (req, res) => {
    const body = req.body as Record<string, string | undefined>;
    let id = body.client_id;
    let secret = body.client_secret;
    const auth = req.headers.authorization;
    if (auth?.startsWith('Basic ')) {
      const [u, p] = Buffer.from(auth.slice(6), 'base64').toString().split(':');
      id = decodeURIComponent(u);
      secret = decodeURIComponent(p ?? '');
    }
    tokenAuth = auth?.startsWith('Basic ') ? 'basic' : 'post';
    const allowed = authMethods.includes(tokenAuth === 'basic' ? 'client_secret_basic' : 'client_secret_post');
    if (!allowed || id !== clientId || secret !== clientSecret) {
      res.status(401).json({ error: 'invalid_client' });
      return;
    }
    const pending = body.code ? codes.get(body.code) : undefined;
    if (body.code) codes.delete(body.code);
    if (!pending || body.redirect_uri !== pending.redirectUri) {
      res.status(400).json({ error: 'invalid_grant' });
      return;
    }
    const challenge = b64url(createHash('sha256').update(body.code_verifier ?? '').digest());
    if (challenge !== pending.codeChallenge) {
      res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE' });
      return;
    }
    const nonce = nonceOverride ?? pending.nonce;
    nonceOverride = null;
    const { sub, ...rest } = pending.claims;
    const inToken = opts.claimsAtUserinfo ? (rest.auth_time ? { auth_time: rest.auth_time } : {}) : rest;
    const signingKey = foreignNext ? foreign.privateKey : privateKey;
    foreignNext = false;
    const idToken = await new SignJWT({ ...inToken, ...(nonce ? { nonce } : {}) })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(issuer)
      .setAudience(clientId)
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(signingKey);
    const accessToken = b64url(randomBytes(16));
    accessTokens.set(accessToken, pending.claims);
    res.json({ access_token: accessToken, token_type: 'Bearer', expires_in: 300, id_token: idToken });
  });

  return {
    issuer,
    clientId,
    clientSecret,
    setClaims(c) {
      claims = { ...claims, ...c };
    },
    overrideNextNonce(n) {
      nonceOverride = n;
    },
    lastAuthorize: () => lastAuthorize,
    signNextWithForeignKey() {
      foreignNext = true;
    },
    lastTokenAuth: () => tokenAuth,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
