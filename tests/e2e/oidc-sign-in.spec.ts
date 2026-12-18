import { test, expect, type Page } from '@playwright/test';
import { json, mockAdminAuth, mockAllRoutes, mockHasUsers } from './fixtures/mocks';

/**
 * Single sign-on on the web: the login button and error banner, and the two Account panes. Every /api call is mocked.
 * Set OIDC_SHOT_DIR to also save screenshots (used for the before/after design review).
 */
const SHOT_DIR = process.env.OIDC_SHOT_DIR;

async function shot(page: Page, name: string) {
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png`, fullPage: false });
}

const envelope = (data: unknown) => json({ ok: true, data });

async function mockStatus(page: Page, enabled: boolean) {
  await page.route('**/api/auth/status', (r) =>
    r.fulfill(envelope({ hasUsers: true, userCount: 2, requiresSetup: false, oidc: { enabled, label: 'Authentik' } })));
}

test.describe('single sign-on', () => {
  test('login screen without single sign-on has no SSO button', async ({ page }) => {
    await mockAllRoutes(page);
    await mockHasUsers(page);
    await page.goto('/library');
    await expect(page.getByRole('button', { name: /^sign in$/i })).toBeVisible();
    await expect(page.getByText(/sign in with/i)).toHaveCount(0);
  });

  test('login screen offers the provider and shows an error coming back from it', async ({ page }) => {
    await mockAllRoutes(page);
    await mockStatus(page, true);
    await page.goto('/?oidcError=not_linked');
    const sso = page.getByRole('link', { name: 'Sign in with Authentik' });
    await expect(sso).toBeVisible();
    await expect(sso).toHaveAttribute('href', '/api/v1/auth/oidc/start?returnTo=%2F');
    await expect(page.getByRole('alert')).toContainText("isn't linked to a Nebulis account");
    await shot(page, 'login-after');
  });

  test('admin configures the provider under Account', async ({ page }) => {
    await mockAllRoutes(page);
    await mockAdminAuth(page);
    await mockStatus(page, true);
    await page.route('**/api/auth/oidc/settings', (r) => r.fulfill(envelope({
      enabled: true,
      issuerUrl: 'https://auth.example.com/application/o/nebulis',
      clientId: 'nebulis',
      publicBaseUrl: 'https://nebulis.example.com',
      buttonLabel: 'Authentik',
      scopes: 'openid profile email',
      autoCreate: false,
      matchByEmail: true,
      accountsWithoutEmail: 0,
      hasClientSecret: true,
      redirectUri: 'https://nebulis.example.com/api/v1/auth/oidc/callback',
      insecureIssuer: false,
    })));
    await page.goto('/settings?tab=account&section=sso');
    await expect(page.getByRole('heading', { name: 'Single sign-on (OIDC)' })).toBeVisible();
    await expect(page.locator('input[readonly]').first()).toHaveValue('https://nebulis.example.com/api/v1/auth/oidc/callback');
    await shot(page, 'settings-sso-after');
  });

  test('the old Account, Sign-in link opens the single sign-on page, which also lists your own linked accounts', async ({ page }) => {
    await mockAllRoutes(page);
    await mockAdminAuth(page);
    await mockStatus(page, true);
    await page.route('**/api/auth/oidc/settings', (r) => r.fulfill(envelope({
      enabled: true, issuerUrl: 'https://auth.example.com/application/o/nebulis', clientId: 'nebulis', publicBaseUrl: 'https://nebulis.example.com',
      buttonLabel: 'Authentik', scopes: 'openid profile email', autoCreate: false, matchByEmail: true, accountsWithoutEmail: 0,
      hasClientSecret: true, redirectUri: 'https://nebulis.example.com/api/v1/auth/oidc/callback', insecureIssuer: false,
    })));
    await page.route('**/api/auth/oidc/identities', (r) => r.fulfill(envelope([
      { id: 'i1', issuer: 'https://auth.example.com/application/o/nebulis', email: 'alex@example.com', createdAt: 1, lastLoginAt: Date.UTC(2026, 10, 16, 3, 0) },
    ])));
    // The server still redirects here after a link, and old bookmarks use it.
    await page.goto('/settings?tab=account&section=sign-in');
    await expect(page.getByRole('heading', { name: 'Single sign-on (OIDC)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your sign-in' })).toBeVisible();
    await expect(page.getByText('alex@example.com')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Link Authentik account' })).toHaveAttribute('href', /^\/api\/v1\/auth\/oidc\/link\?from=http%3A%2F%2Flocalhost%3A5173$/);
    await shot(page, 'settings-signin-after');
  });
});
