/**
 * Single sign-on (OIDC) provider configuration: one row in `oidcConfig`. The client secret is sealed with secretBox and never
 * leaves the server; the admin view reports only whether one is stored.
 */
import db from '../db.js';
import { decrypt, encrypt } from '../crypto/secretBox.js';
import type { OidcSettingsBody } from './schemas.js';
import { OIDC_PASSWORD_SENTINEL } from '../auth.js';

export interface OidcConfig {
  enabled: boolean;
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  publicBaseUrl: string;
  buttonLabel: string;
  scopes: string;
  autoCreate: boolean;
  /** Sign in the one account whose email equals the provider's verified email, then link it. */
  matchByEmail: boolean;
}

export type OidcAdminView = Omit<OidcConfig, 'clientSecret'> & {
  hasClientSecret: boolean;
  /** Accounts with no email: they cannot be matched by email until one is set. */
  accountsWithoutEmail: number;
  /** Accounts with no password: turning single sign-on off, or pointing it elsewhere, locks them out. */
  ssoOnlyAccounts: number;
  redirectUri: string;
  insecureIssuer: boolean;
};

interface OidcConfigRow {
  enabled: number;
  issuerUrl: string;
  clientId: string;
  clientSecretEnc: string;
  publicBaseUrl: string;
  buttonLabel: string;
  scopes: string;
  autoCreate: number;
  matchByEmail: number;
}

const DEFAULTS: OidcConfig = {
  enabled: false,
  issuerUrl: '',
  clientId: '',
  clientSecret: '',
  publicBaseUrl: '',
  buttonLabel: 'Single sign-on',
  scopes: 'openid profile email',
  autoCreate: false,
  // Off until an admin turns it on: it is only safe with a provider that checks who owns an email.
  matchByEmail: false,
};

export const OIDC_CALLBACK_PATH = '/api/v1/auth/oidc/callback';

const stmts = {
  noEmailCount: db.prepare<[], { n: number }>("SELECT COUNT(*) AS n FROM users WHERE email = ''"),
  ssoOnlyCount: db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM users WHERE passwordHash = ?'),
  get: db.prepare<[], OidcConfigRow>(
    'SELECT enabled, issuerUrl, clientId, clientSecretEnc, publicBaseUrl, buttonLabel, scopes, autoCreate, matchByEmail FROM oidcConfig WHERE id = 1',
  ),
  upsert: db.prepare(
    `INSERT INTO oidcConfig (id, enabled, issuerUrl, clientId, clientSecretEnc, publicBaseUrl, buttonLabel, scopes, autoCreate, matchByEmail, updatedAt)
     VALUES (1, @enabled, @issuerUrl, @clientId, @clientSecretEnc, @publicBaseUrl, @buttonLabel, @scopes, @autoCreate, @matchByEmail, @updatedAt)
     ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, issuerUrl = excluded.issuerUrl, clientId = excluded.clientId,
       clientSecretEnc = excluded.clientSecretEnc, publicBaseUrl = excluded.publicBaseUrl, buttonLabel = excluded.buttonLabel,
       scopes = excluded.scopes, autoCreate = excluded.autoCreate, matchByEmail = excluded.matchByEmail, updatedAt = excluded.updatedAt`,
  ),
};

function unseal(blob: string): string {
  if (!blob) return '';
  try {
    return decrypt(blob);
  } catch {
    // A data key that changed (restored DATA_DIR without .data-key) makes the secret unreadable; treat it as unset so the
    // admin sees "no secret" and enters it again rather than the server failing every sign-in with a decrypt error.
    return '';
  }
}

export function getOidcConfig(): OidcConfig {
  const row = stmts.get.get();
  if (!row) return { ...DEFAULTS };
  return {
    enabled: row.enabled === 1,
    issuerUrl: row.issuerUrl,
    clientId: row.clientId,
    clientSecret: unseal(row.clientSecretEnc),
    publicBaseUrl: row.publicBaseUrl,
    buttonLabel: row.buttonLabel,
    scopes: row.scopes,
    autoCreate: row.autoCreate === 1,
    matchByEmail: row.matchByEmail === 1,
  };
}

export function redirectUriFor(cfg: Pick<OidcConfig, 'publicBaseUrl'>): string {
  return `${cfg.publicBaseUrl.replace(/\/+$/, '')}${OIDC_CALLBACK_PATH}`;
}

export function isInsecureIssuer(issuerUrl: string): boolean {
  return issuerUrl.toLowerCase().startsWith('http:');
}

/**
 * Email matching trusts what the provider says about an address. Over plain http on a network, anyone in between can say it
 * for the provider (the signing keys travel the same way), so matching is only used over https or on this machine.
 */
export function isEmailMatchAllowed(issuerUrl: string): boolean {
  if (!isInsecureIssuer(issuerUrl)) return true;
  try {
    const host = new URL(issuerUrl).hostname;
    return host === 'localhost' || host === '[::1]' || /^127(\.\d+){3}$/.test(host);
  } catch {
    return false;
  }
}

export function getOidcConfigForAdmin(): OidcAdminView {
  const { clientSecret, ...rest } = getOidcConfig();
  return {
    ...rest,
    hasClientSecret: clientSecret !== '',
    accountsWithoutEmail: stmts.noEmailCount.get()?.n ?? 0,
    ssoOnlyAccounts: stmts.ssoOnlyCount.get(OIDC_PASSWORD_SENTINEL)?.n ?? 0,
    redirectUri: rest.publicBaseUrl ? redirectUriFor(rest) : '',
    insecureIssuer: isInsecureIssuer(rest.issuerUrl),
  };
}

export function saveOidcConfig(input: OidcSettingsBody): void {
  const current = getOidcConfig();
  const secret = input.clientSecret === undefined || input.clientSecret === null ? current.clientSecret : input.clientSecret;
  stmts.upsert.run({
    enabled: input.enabled ? 1 : 0,
    // Kept exactly as entered: discovery requires the issuer to match the provider's own, and some (Authentik) end in '/'.
    issuerUrl: input.issuerUrl,
    clientId: input.clientId,
    clientSecretEnc: secret ? encrypt(secret) : '',
    publicBaseUrl: input.publicBaseUrl.replace(/(?<!\/)\/+$/, ''),
    buttonLabel: input.buttonLabel,
    scopes: input.scopes,
    autoCreate: input.autoCreate ? 1 : 0,
    matchByEmail: input.matchByEmail ? 1 : 0,
    updatedAt: Date.now(),
  });
}

/** True when sign-on is on and has everything a sign-in needs. */
export function isOidcUsable(cfg: OidcConfig = getOidcConfig()): boolean {
  return cfg.enabled && cfg.issuerUrl !== '' && cfg.clientId !== '' && cfg.publicBaseUrl !== '';
}

export function getPublicOidcInfo(): { enabled: boolean; label: string } {
  const cfg = getOidcConfig();
  return { enabled: isOidcUsable(cfg), label: cfg.buttonLabel };
}
