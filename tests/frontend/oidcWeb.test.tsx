// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import i18n from '../../src/i18n';
import enCommon from '../../src/locales/en/common.json';
import enSettings from '../../src/locales/en/settings.json';
import { LoginModal } from '../../src/components/LoginModal';
import { SingleSignOnSection } from '../../src/components/settings/SingleSignOnSection';
import { LinkedSignInSection } from '../../src/components/settings/LinkedSignInSection';
import { SingleSignOnPage } from '../../src/components/settings/SingleSignOnPage';
import { normalizeSettingsSection } from '../../src/components/settings/settingsNavItems';
import { buildOidcSettingsBody, emailMatchIgnored, formFromView, parseOidcError, previewRedirectUri } from '../../src/lib/oidcSettings';
import type { OidcAdminView } from '../../src/lib/api/oidc';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

/** Mounts into the document (the login modal renders through a portal, which static markup cannot show). */
async function mount(node: ReactNode, data: Array<[unknown[], unknown]>): Promise<string> {
  const client = new QueryClient();
  for (const [key, value] of data) client.setQueryData(key, value);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<QueryClientProvider client={client}><ThemeProvider>{node}</ThemeProvider></QueryClientProvider>);
  });
  const html = document.body.innerHTML;
  await act(async () => root.unmount());
  host.remove();
  return html;
}

function withData(node: ReactNode, data: Array<[unknown[], unknown]>): string {
  const client = new QueryClient();
  for (const [key, value] of data) client.setQueryData(key, value);
  return renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const status = (enabled: boolean) => ({ hasUsers: true, userCount: 1, requiresSetup: false, oidc: { enabled, label: 'Authentik' } });

const view: OidcAdminView = {
  enabled: true,
  issuerUrl: 'http://auth.lan:9091',
  clientId: 'nebulis',
  publicBaseUrl: 'https://n.example.com',
  buttonLabel: 'Authelia',
  scopes: 'openid profile email',
  autoCreate: false,
  matchByEmail: true,
  accountsWithoutEmail: 2,
  ssoOnlyAccounts: 0,
  hasClientSecret: true,
  redirectUri: 'https://n.example.com/api/v1/auth/oidc/callback',
  insecureIssuer: true,
};

describe('single sign-on helpers', () => {
  it('does not send clientSecret when left blank', () => {
    const form = formFromView(view, 'http://localhost:3002');
    expect('clientSecret' in buildOidcSettingsBody(form, '')).toBe(false);
    expect(buildOidcSettingsBody(form, 'new').clientSecret).toBe('new');
  });

  it('suggests this page origin as the public URL when none is saved', () => {
    expect(formFromView(undefined, 'http://nebulis.local:3002').publicBaseUrl).toBe('http://nebulis.local:3002');
    expect(formFromView(view, 'http://other').publicBaseUrl).toBe('https://n.example.com');
  });

  it('sends the email-match switch, off unless the saved settings say otherwise', () => {
    expect(formFromView(undefined, 'http://x').matchByEmail).toBe(false);
    expect(formFromView({ ...view, matchByEmail: false }, 'http://x').matchByEmail).toBe(false);
    expect(buildOidcSettingsBody(formFromView(view, 'http://x'), '').matchByEmail).toBe(true);
  });

  it('previews the redirect URI from the public URL', () => {
    expect(previewRedirectUri('https://n.example.com/')).toBe('https://n.example.com/api/v1/auth/oidc/callback');
    expect(previewRedirectUri('  ')).toBe('');
  });

  it('reads only known error codes from the query', () => {
    expect(parseOidcError('?oidcError=not_linked')).toBe('not_linked');
    expect(parseOidcError('?oidcError=<script>')).toBeNull();
    expect(parseOidcError('')).toBeNull();
  });
});

describe('LoginModal', () => {
  beforeAll(() => {
    // The modal checks once for a session cookie; answer "no session".
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
  });

  it.each([
    [401, 'LOGIN_FAILED', 'Invalid username or password', enCommon.auth.loginFailed],
    [429, 'RATE_LIMITED', 'Too many attempts. Please wait a few minutes and try again.', 'Too many requests at once'],
  ])('says in the owner\'s language why a sign-in was refused (%i)', async (code, errorCode, message, said) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('/auth/login')
      ? new Response(JSON.stringify({ ok: false, data: null, error: { code: errorCode, message } }), { status: code })
      : new Response('{}', { status: 401 })));
    const client = new QueryClient();
    client.setQueryData(['auth-status'], status(false));
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => { root.render(<QueryClientProvider client={client}><ThemeProvider><LoginModal onLogin={() => {}} /></ThemeProvider></QueryClientProvider>); });
    await act(async () => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await new Promise(r => setTimeout(r, 30)); });
    expect(document.body.textContent).toContain(said);
    await act(async () => root.unmount());
    host.remove();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
  });

  it('names the tab while it shows', async () => {
    document.title = 'Library · Nebulis';
    await mount(<LoginModal onLogin={() => {}} />, [[['auth-status'], status(false)]]);
    expect(document.title).toBe(enCommon.auth.title);
  });

  it('shows SSO button only when status.oidc.enabled', async () => {
    const on = await mount(<LoginModal onLogin={() => {}} />, [[['auth-status'], status(true)]]);
    expect(on).toContain('Sign in with Authentik');
    expect(on).toContain('/api/v1/auth/oidc/start?returnTo=%2F');
    const off = await mount(<LoginModal onLogin={() => {}} />, [[['auth-status'], status(false)]]);
    expect(off).not.toContain('Sign in with');
  });

  it('renders not_linked banner from query', async () => {
    window.history.replaceState(null, '', '/?oidcError=not_linked');
    const html = await mount(<LoginModal onLogin={() => {}} />, [[['auth-status'], status(true)]]);
    expect(html).toContain(enCommon.auth.oidcError.not_linked);
  });

  it('follow-up 6: clears the error from the address bar once shown', async () => {
    window.history.replaceState(null, '', '/?oidcError=not_linked&keep=1');
    const html = await mount(<LoginModal onLogin={() => {}} />, [[['auth-status'], status(true)]]);
    expect(html).toContain(enCommon.auth.oidcError.not_linked);
    expect(window.location.search).toBe('?keep=1');
  });

  it('carries on into the app when a session cookie already exists', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    const onLogin = vi.fn();
    await mount(<LoginModal onLogin={onLogin} />, [[['auth-status'], status(true)]]);
    expect(onLogin).toHaveBeenCalledTimes(1);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
  });

  it('does not sign back in with a cookie that a failed sign-out left behind', async () => {
    localStorage.setItem('nebulis_signed_out', '1');
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const onLogin = vi.fn();
    await mount(<LoginModal onLogin={onLogin} />, [[['auth-status'], status(true)]]);
    expect(onLogin).not.toHaveBeenCalled();
    // It finishes the sign-out instead, and forgets the mark once the server has taken it.
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/auth/logout', expect.objectContaining({ method: 'POST' }));
    expect(localStorage.getItem('nebulis_signed_out')).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })));
  });
});

describe('SingleSignOnSection', () => {
  it('shows redirect URI derived from public URL and the insecure warning', () => {
    const html = withData(<SingleSignOnSection isDark={false} />, [[['oidc-settings'], view]]);
    expect(html).toContain(enSettings.sso.title);
    expect(html).toContain('https://n.example.com/api/v1/auth/oidc/callback');
    expect(html).toContain(enSettings.sso.insecure.replace(/'/g, '&#x27;'));
    expect(html).toContain(enSettings.sso.clientSecretSaved);
  });

  it('keeps help text in (i) tooltips instead of paragraphs, but leaves warnings visible', () => {
    const html = withData(<SingleSignOnSection isDark={false} />, [[['oidc-settings'], view]]);
    for (const help of [enSettings.sso.redirectUriHelp, enSettings.sso.publicBaseUrlHelp, enSettings.sso.clientSecretSaved]) {
      expect(html, help).toContain(help); // still reachable, in the (i) button's label
      const visible = new RegExp(`<p[^>]*>[^<]*${help.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
      expect(html, `${help} should not be a visible paragraph`).not.toMatch(visible);
    }
    // The plain-http warning and the missing-email note are things to act on, so they stay on the page.
    expect(html).toContain(enSettings.sso.insecure.replace(/'/g, '&#x27;'));
    expect(html).toContain('2 accounts have no email');
  });

  it('shows the email switch and warns how many accounts have no email', () => {
    const html = withData(<SingleSignOnSection isDark={false} />, [[['oidc-settings'], view]]);
    expect(html).toContain(enSettings.sso.matchByEmail);
    expect(html).toContain('2 accounts have no email');
    const none = withData(<SingleSignOnSection isDark={false} />, [[['oidc-settings'], { ...view, accountsWithoutEmail: 0 }]]);
    expect(none).not.toContain('have no email');
    const off = withData(<SingleSignOnSection isDark={false} />, [[['oidc-settings'], { ...view, matchByEmail: false }]]);
    expect(off).not.toContain('have no email');
  });
});

describe('SingleSignOnSection warnings', () => {
  const render = (over: Partial<OidcAdminView>) => withData(<SingleSignOnSection isDark={false} />, [[['oidc-settings'], { ...view, ...over }]]);
  const text = (s: string) => s.replace(/'/g, '&#x27;');

  it('shows the takeover warning as a paragraph while email matching is on over https', () => {
    expect(render({ issuerUrl: 'https://auth.example.com' })).toContain(text(enSettings.sso.matchByEmailWarning));
    expect(render({ issuerUrl: 'https://auth.example.com', matchByEmail: false })).not.toContain(text(enSettings.sso.matchByEmailWarning));
  });

  it('says email matching is not used over plain http on a network', () => {
    expect(emailMatchIgnored('http://auth.lan:9091')).toBe(true);
    expect(emailMatchIgnored('http://localhost:9091')).toBe(false);
    expect(emailMatchIgnored('https://auth.example.com')).toBe(false);
    expect(render({})).toContain(text(enSettings.sso.matchByEmailHttp));
  });
});

describe('review: auto-create warning', () => {
  it('warns that anyone at a public provider would get an account', () => {
    expect(enSettings.sso.autoCreateHelp).toMatch(/Google/);
  });
});

describe('LinkedSignInSection', () => {
  it('lists linked accounts and offers a link button when sign-on is on', () => {
    const html = withData(<LinkedSignInSection isDark={false} />, [
      [['auth-status'], status(true)],
      [['oidc-identities'], [{ id: 'i1', issuer: 'https://auth.example.com/app', email: 'bob@example.com', createdAt: 1, lastLoginAt: null }]],
    ]);
    expect(html).toContain('bob@example.com');
    expect(html).toContain('auth.example.com');
    expect(html).toContain('Link Authentik account');
    expect(html).toContain('/api/v1/auth/oidc/link?from=');
    expect(html).toContain(encodeURIComponent(window.location.origin));
  });

  it('review: names the account that was just linked', () => {
    window.history.replaceState(null, '', '/settings?tab=account&section=sign-in&oidcLinked=1');
    const html = withData(<LinkedSignInSection isDark={false} />, [
      [['auth-status'], status(true)],
      [['oidc-identities'], [
        { id: 'old', issuer: 'https://auth.example.com/app', email: 'old@example.com', createdAt: 1, lastLoginAt: null },
        { id: 'new', issuer: 'https://auth.example.com/app', email: 'new@example.com', createdAt: 2, lastLoginAt: null },
      ]],
    ]);
    expect(html).toContain('Linked new@example.com');
  });

  it('says sign-on is off when it is', () => {
    const html = withData(<LinkedSignInSection isDark={false} />, [[['auth-status'], status(false)], [['oidc-identities'], []]]);
    expect(html).toContain(enSettings.signIn.off);
  });
});

describe('Single sign-on page (settings and your own sign-in on one page)', () => {
  const data: Array<[unknown[], unknown]> = [
    [['auth-status'], status(true)],
    [['oidc-settings'], view],
    [['oidc-identities'], [{ id: 'i1', issuer: 'https://auth.example.com/app', email: 'alex@example.com', createdAt: 1, lastLoginAt: null }]],
  ];

  it('shows an administrator the provider settings and their own linked accounts', () => {
    const html = withData(<SingleSignOnPage isDark={false} isAdmin />, data);
    expect(html).toContain(enSettings.sso.title);
    expect(html).toContain(enSettings.signIn.title);
    expect(html.indexOf(enSettings.sso.title)).toBeLessThan(html.indexOf(enSettings.signIn.title));
    expect(html).toContain('alex@example.com');
  });

  it('shows everyone else only their own linked accounts', () => {
    const html = withData(<SingleSignOnPage isDark={false} isAdmin={false} />, data);
    expect(html).not.toContain(enSettings.sso.title);
    expect(html).not.toContain(enSettings.sso.clientSecret);
    expect(html).toContain(enSettings.signIn.title);
    expect(html).toContain('alex@example.com');
  });

  it('the old sign-in section id still opens this page', () => {
    expect(normalizeSettingsSection('sign-in')).toBe('sso');
    expect(normalizeSettingsSection('sso')).toBe('sso');
    expect(normalizeSettingsSection('users')).toBe('users');
    expect(normalizeSettingsSection(null)).toBe('');
  });
});
