import { fetchJSON } from './client';
import { clearSignedOutMark, isMarkedSignedOut } from '../signOutMark';

/** Browser path to the OIDC routes. Navigations go to /api/v1 so the attempt's cookie (path /api/v1/auth/oidc) matches. */
const OIDC_BASE = '/api/v1/auth/oidc';

export interface OidcAdminView {
  enabled: boolean;
  issuerUrl: string;
  clientId: string;
  publicBaseUrl: string;
  buttonLabel: string;
  scopes: string;
  autoCreate: boolean;
  matchByEmail: boolean;
  accountsWithoutEmail: number;
  ssoOnlyAccounts: number;
  hasClientSecret: boolean;
  redirectUri: string;
  insecureIssuer: boolean;
}

export interface OidcSettingsBody {
  enabled: boolean;
  issuerUrl: string;
  clientId: string;
  /** Omitted keeps the stored secret. */
  clientSecret?: string;
  publicBaseUrl: string;
  buttonLabel: string;
  scopes: string;
  autoCreate: boolean;
  matchByEmail: boolean;
}

export type OidcTestResult = { ok: true; issuer: string } | { ok: false; message: string };

export interface LinkedIdentity {
  id: string;
  issuer: string;
  email: string;
  createdAt: number;
  lastLoginAt: number | null;
}

export const getOidcSettings = () => fetchJSON<OidcAdminView>('/auth/oidc/settings');
export const saveOidcSettings = (body: OidcSettingsBody) =>
  fetchJSON<OidcAdminView>('/auth/oidc/settings', { method: 'PUT', body: JSON.stringify(body) });
export const testOidcSettings = (body: OidcSettingsBody) =>
  fetchJSON<OidcTestResult>('/auth/oidc/settings/test', { method: 'POST', body: JSON.stringify(body) });
export const listMyIdentities = () => fetchJSON<LinkedIdentity[]>('/auth/oidc/identities');
export const unlinkIdentity = (id: string) =>
  fetchJSON<{ ok: true }>(`/auth/oidc/identities/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** Another account's linked sign-ins, for administrators. */
export const listUserIdentities = (userId: string) => fetchJSON<LinkedIdentity[]>(`/auth/users/${encodeURIComponent(userId)}/identities`);
export const unlinkUserIdentity = (userId: string, identityId: string) =>
  fetchJSON<{ ok: true }>(`/auth/users/${encodeURIComponent(userId)}/identities/${encodeURIComponent(identityId)}`, { method: 'DELETE' });

export function oidcStartUrl(mode: 'login' | 'link', returnTo = '/'): string {
  // The server cannot tell which address the browser used (proxies rewrite Host), so the page says.
  if (mode === 'link') return `${OIDC_BASE}/link?from=${encodeURIComponent(typeof window === 'undefined' ? '' : window.location.origin)}`;
  return `${OIDC_BASE}/start?returnTo=${encodeURIComponent(returnTo)}`;
}

/**
 * True when the browser already holds a valid session cookie. A single sign-on lands here with the cookie set but no
 * local "signed in" flag, so the login screen checks once before asking for a password. Plain fetch, not fetchJSON: a 401
 * here is the normal answer and must not raise the app-wide "signed out" event.
 */
export async function hasCookieSession(): Promise<boolean> {
  // A sign-out the server never received leaves the cookie behind. Finish it instead of signing back in with it.
  if (isMarkedSignedOut()) {
    try {
      const res = await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' });
      if (res.ok) clearSignedOutMark();
    } catch { /* still unreachable: the mark stays */ }
    return false;
  }
  try {
    const res = await fetch('/api/v1/auth/me', { credentials: 'same-origin' });
    return res.ok;
  } catch {
    return false;
  }
}
