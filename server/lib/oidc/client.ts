/**
 * Thin wrapper over openid-client: discovery (cached), the authorization URL (code flow, S256 PKCE, state, nonce) and the
 * code exchange, which validates the ID token (signature against the provider's published keys, issuer, audience, expiry,
 * nonce) and returns its claims, completed from UserInfo when the ID token leaves them out.
 */
import { createHash } from 'crypto';
import {
  allowInsecureRequests,
  authorizationCodeGrant,
  buildAuthorizationUrl as oidcAuthorizationUrl,
  calculatePKCECodeChallenge,
  ClientSecretBasic,
  Configuration,
  discovery,
  enableNonRepudiationChecks,
  fetchUserInfo,
} from 'openid-client';
import { log } from '../logger.js';
import { isInsecureIssuer, redirectUriFor, type OidcConfig } from './config.js';
import type { OidcTx } from './transactions.js';

export interface OidcClaims {
  issuer: string;
  subject: string;
  email?: string;
  emailVerified?: boolean;
  preferredUsername?: string;
  name?: string;
  /** When the person last signed in at the provider (epoch seconds), if it says. */
  authTime?: number;
}

type DiscoveryInput = Pick<OidcConfig, 'issuerUrl' | 'clientId' | 'clientSecret'>;

const DISCOVERY_TIMEOUT_SEC = 10;
const cache = new Map<string, Promise<Configuration>>();

function cacheKey(cfg: DiscoveryInput): string {
  const secretHash = createHash('sha256').update(cfg.clientSecret).digest('hex');
  return `${cfg.issuerUrl}|${cfg.clientId}|${secretHash}`;
}

function discover(cfg: DiscoveryInput): Promise<Configuration> {
  return discovery(new URL(cfg.issuerUrl), cfg.clientId, cfg.clientSecret || undefined, undefined, {
    // Without the non-repudiation check an ID token's signature is not verified at all (TLS is trusted instead).
    execute: [enableNonRepudiationChecks, ...(isInsecureIssuer(cfg.issuerUrl) ? [allowInsecureRequests] : [])],
    timeout: DISCOVERY_TIMEOUT_SEC,
  });
}

function configurationFor(cfg: DiscoveryInput): Promise<Configuration> {
  const key = cacheKey(cfg);
  let entry = cache.get(key);
  if (!entry) {
    entry = discover(cfg);
    // A failed discovery (provider down) must not stick: drop it so the next sign-in tries again.
    entry.catch(() => cache.delete(key));
    cache.set(key, entry);
  }
  return entry;
}

/** The same provider and client, authenticating with an Authorization header instead of a body field. */
function withBasicAuth(config: Configuration, cfg: DiscoveryInput): Configuration {
  const basic = new Configuration(config.serverMetadata(), cfg.clientId, undefined, ClientSecretBasic(cfg.clientSecret));
  basic.timeout = DISCOVERY_TIMEOUT_SEC;
  enableNonRepudiationChecks(basic);
  if (isInsecureIssuer(cfg.issuerUrl)) allowInsecureRequests(basic);
  return basic;
}

/** The token endpoint turned the client away (as opposed to the code, the user or the network). */
function isClientAuthRefusal(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  return ('error' in err && err.error === 'invalid_client') || ('status' in err && err.status === 401);
}

export function resetDiscoveryCache(): void {
  cache.clear();
}

export async function buildAuthorizationUrl(cfg: OidcConfig, tx: OidcTx): Promise<URL> {
  const config = await configurationFor(cfg);
  return oidcAuthorizationUrl(config, {
    redirect_uri: redirectUriFor(cfg),
    scope: cfg.scopes,
    state: tx.state,
    nonce: tx.nonce,
    code_challenge: await calculatePKCECodeChallenge(tx.codeVerifier),
    code_challenge_method: 'S256',
    // Linking must be done by the person at the keyboard, not by whatever provider session the browser already holds (a
    // family member's, on a shared computer), so the provider is asked to sign in again.
    ...(tx.mode === 'link' ? { prompt: 'login' } : {}),
  });
}

/**
 * `callbackUrl` must be the public redirect URI plus the provider's query string: openid-client sends its origin and path as
 * `redirect_uri` in the token request, which has to match the one in the authorization request exactly.
 */
export async function exchangeCode(cfg: OidcConfig, callbackUrl: URL, tx: OidcTx): Promise<OidcClaims> {
  let config = await configurationFor(cfg);
  const grant = (using: Configuration) =>
    authorizationCodeGrant(using, new URL(callbackUrl), {
      pkceCodeVerifier: tx.codeVerifier,
      expectedState: tx.state,
      expectedNonce: tx.nonce,
      idTokenExpected: true,
    });
  let tokens: Awaited<ReturnType<typeof grant>>;
  try {
    tokens = await grant(config);
  } catch (err) {
    // client_secret_post is tried first; a client registered for client_secret_basic only (Authelia's default) refuses it
    // before it looks at the code, so the same code can be sent again the other way. The way that works is remembered.
    if (!cfg.clientSecret || !isClientAuthRefusal(err)) throw err;
    config = withBasicAuth(config, cfg);
    tokens = await grant(config);
    cache.set(cacheKey(cfg), Promise.resolve(config));
  }
  const claims = tokens.claims();
  if (!claims) throw new Error('The provider returned no ID token');
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
  // Some providers (Authelia 4.39 and later by default) put only the subject in the ID token and serve the rest from
  // UserInfo. An email and its verified flag are always taken from the same place.
  let profile: Record<string, unknown> = {};
  const incomplete = !str(claims.email) || !str(claims.preferred_username);
  if (incomplete && config.serverMetadata().userinfo_endpoint) {
    try {
      profile = await fetchUserInfo(config, tokens.access_token, claims.sub);
    } catch (err) {
      log.warn({ err }, 'single sign-on: UserInfo request failed; using the ID token claims only');
    }
  }
  const emailSource: Record<string, unknown> = str(claims.email) ? claims : profile;
  const verified = emailSource.email_verified;
  return {
    issuer: claims.iss,
    subject: claims.sub,
    email: str(emailSource.email),
    emailVerified: typeof verified === 'boolean' ? verified : undefined,
    preferredUsername: str(claims.preferred_username) ?? str(profile.preferred_username),
    name: str(claims.name) ?? str(profile.name),
    authTime: typeof claims.auth_time === 'number' ? claims.auth_time : undefined,
  };
}

/** Asks the provider each time (never the cache): this is what "Test connection" reports. */
export async function testDiscovery(cfg: DiscoveryInput): Promise<{ ok: true; issuer: string } | { ok: false; message: string }> {
  try {
    const config = await discover(cfg);
    return { ok: true, issuer: config.serverMetadata().issuer };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Discovery failed' };
  }
}
