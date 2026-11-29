/** Pure helpers for the single sign-on settings pane and login screen (kept out of component files for react-refresh). */
import type { OidcAdminView, OidcSettingsBody } from './api/oidc';

export interface OidcForm {
  enabled: boolean;
  issuerUrl: string;
  clientId: string;
  publicBaseUrl: string;
  buttonLabel: string;
  scopes: string;
  autoCreate: boolean;
  matchByEmail: boolean;
}

export function formFromView(view: OidcAdminView | undefined, origin: string): OidcForm {
  return {
    enabled: view?.enabled ?? false,
    issuerUrl: view?.issuerUrl ?? '',
    clientId: view?.clientId ?? '',
    // Suggest the address this page was opened on; the admin changes it when a proxy serves another one.
    publicBaseUrl: view?.publicBaseUrl || origin,
    buttonLabel: view?.buttonLabel ?? 'Single sign-on',
    scopes: view?.scopes ?? 'openid profile email',
    autoCreate: view?.autoCreate ?? false,
    matchByEmail: view?.matchByEmail ?? false,
  };
}

/** A blank secret field means "keep the stored one", so the key is left out entirely. */
export function buildOidcSettingsBody(form: OidcForm, secretInput: string): OidcSettingsBody {
  const body: OidcSettingsBody = {
    ...form,
    issuerUrl: form.issuerUrl.trim(),
    clientId: form.clientId.trim(),
    publicBaseUrl: form.publicBaseUrl.trim(),
    buttonLabel: form.buttonLabel.trim(),
    scopes: form.scopes.trim(),
  };
  if (secretInput !== '') body.clientSecret = secretInput;
  return body;
}

export function previewRedirectUri(publicBaseUrl: string): string {
  const trimmed = publicBaseUrl.trim().replace(/\/+$/, '');
  return trimmed ? `${trimmed}/api/v1/auth/oidc/callback` : '';
}

export function isInsecureUrl(url: string): boolean {
  return url.trim().toLowerCase().startsWith('http:');
}

/** Mirrors isEmailMatchAllowed on the server: plain http is only trusted for matching on this machine. */
export function emailMatchIgnored(issuerUrl: string): boolean {
  if (!isInsecureUrl(issuerUrl)) return false;
  try {
    const host = new URL(issuerUrl.trim()).hostname;
    return !(host === 'localhost' || host === '[::1]' || /^127(\.\d+){3}$/.test(host));
  } catch {
    return true;
  }
}

export function issuerHost(issuer: string): string {
  try {
    return new URL(issuer).host;
  } catch {
    return issuer;
  }
}

export const OIDC_ERROR_CODES = ['oidc_disabled', 'state_mismatch', 'provider_error', 'not_linked', 'already_linked', 'invalid_grant', 'wrong_address'] as const;
export type OidcErrorCode = (typeof OIDC_ERROR_CODES)[number];

export function parseOidcError(search: string): OidcErrorCode | null {
  const code = new URLSearchParams(search).get('oidcError');
  return OIDC_ERROR_CODES.find((c) => c === code) ?? null;
}

/** Removes the one-shot sign-in flags from the address bar once they have been read, so a reload or a later visit does
 *  not show the message again. Other query parameters stay. */
export function clearOidcFlagsFromUrl(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has('oidcError') && !url.searchParams.has('oidcLinked')) return;
  url.searchParams.delete('oidcError');
  url.searchParams.delete('oidcLinked');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}
