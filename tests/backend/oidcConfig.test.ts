import { describe, it, expect, beforeEach } from 'vitest';
import db from '../../server/lib/db';
import {
  getOidcConfig,
  getOidcConfigForAdmin,
  getPublicOidcInfo,
  redirectUriFor,
  saveOidcConfig,
} from '../../server/lib/oidc/config';
import { OidcSettingsBodySchema, type OidcSettingsBody } from '../../server/lib/oidc/schemas';

const base: OidcSettingsBody = {
  enabled: true,
  issuerUrl: 'https://idp.example.com',
  clientId: 'nebulis',
  clientSecret: 's3cret',
  publicBaseUrl: 'https://n.example.com',
  buttonLabel: 'Authentik',
  scopes: 'openid profile email',
  autoCreate: false,
  matchByEmail: true,
};

describe('OIDC provider config', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM oidcConfig').run();
  });

  it('round-trips config and encrypts the secret', () => {
    saveOidcConfig(base);
    const raw = db.prepare('SELECT clientSecretEnc FROM oidcConfig WHERE id = 1').get() as { clientSecretEnc: string };
    expect(raw.clientSecretEnc).not.toBe('s3cret');
    expect(raw.clientSecretEnc).not.toContain('s3cret');
    const cfg = getOidcConfig();
    expect(cfg.clientSecret).toBe('s3cret');
    expect(cfg.issuerUrl).toBe('https://idp.example.com');
    expect(cfg.enabled).toBe(true);
    expect(cfg.buttonLabel).toBe('Authentik');
  });

  it('keeps the stored secret when clientSecret is omitted or null', () => {
    saveOidcConfig(base);
    const withoutSecret: OidcSettingsBody = { ...base, buttonLabel: 'Changed' };
    delete withoutSecret.clientSecret;
    saveOidcConfig(withoutSecret);
    expect(getOidcConfig().clientSecret).toBe('s3cret');
    saveOidcConfig({ ...base, clientSecret: null });
    expect(getOidcConfig().clientSecret).toBe('s3cret');
    saveOidcConfig({ ...base, clientSecret: '' });
    expect(getOidcConfig().clientSecret).toBe('');
  });

  it('admin view never contains the secret', () => {
    saveOidcConfig(base);
    const view = getOidcConfigForAdmin();
    expect(JSON.stringify(view)).not.toContain('s3cret');
    expect(view.hasClientSecret).toBe(true);
    expect(view.redirectUri).toBe('https://n.example.com/api/v1/auth/oidc/callback');
    expect(view.insecureIssuer).toBe(false);
    saveOidcConfig({ ...base, issuerUrl: 'http://auth.lan:9091' });
    expect(getOidcConfigForAdmin().insecureIssuer).toBe(true);
  });

  it('redirectUriFor strips trailing slash', () => {
    expect(redirectUriFor({ ...getOidcConfig(), publicBaseUrl: 'https://n.example.com/' }))
      .toBe('https://n.example.com/api/v1/auth/oidc/callback');
  });

  it('defaults when no row exists', () => {
    const cfg = getOidcConfig();
    expect(cfg.enabled).toBe(false);
    expect(cfg.scopes).toBe('openid profile email');
    expect(cfg.buttonLabel).toBe('Single sign-on');
    expect(cfg.matchByEmail).toBe(false);
  });

  it('public info is disabled when incomplete', () => {
    expect(getPublicOidcInfo()).toEqual({ enabled: false, label: 'Single sign-on' });
    saveOidcConfig(base);
    expect(getPublicOidcInfo()).toEqual({ enabled: true, label: 'Authentik' });
    saveOidcConfig({ ...base, enabled: false });
    expect(getPublicOidcInfo().enabled).toBe(false);
  });

  it('schema rejects enabling without issuer', () => {
    expect(OidcSettingsBodySchema.safeParse({ ...base, issuerUrl: '' }).success).toBe(false);
    expect(OidcSettingsBodySchema.safeParse({ ...base, enabled: false, issuerUrl: '', clientId: '', publicBaseUrl: '' }).success).toBe(true);
  });

  it('schema rejects scopes without openid', () => {
    expect(OidcSettingsBodySchema.safeParse({ ...base, scopes: 'profile email' }).success).toBe(false);
  });

  it('schema rejects non-http urls', () => {
    expect(OidcSettingsBodySchema.safeParse({ ...base, issuerUrl: 'javascript:alert(1)' }).success).toBe(false);
    expect(OidcSettingsBodySchema.safeParse({ ...base, publicBaseUrl: 'ftp://n.example.com' }).success).toBe(false);
  });
});
