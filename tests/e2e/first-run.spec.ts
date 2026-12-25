import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, ok } from './fixtures/mocks';
import { mockFreshInstall, reachTelescopeStep } from './fixtures/onboarding';

/** What someone sees on the first day: Home with what they skipped, and nothing that opens by itself. */

const json = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(data)) });

const SITE = {
  id: 'site-1', name: 'My Location', latitude: null as number | null, longitude: null as number | null, timezone: 'America/Los_Angeles',
  minAlt: 20, horizonProfile: Array(36).fill(0), visibleSkyMap: [], bortleClass: null, isDefault: true,
};

async function mockInstall(page: Page, { located = false, telescopes = [] as unknown[], objects = [] as unknown[] } = {}) {
  const site = located ? { ...SITE, latitude: 34.1, longitude: -118.2 } : SITE;
  await page.route('**/api/sites', r => r.fulfill(json([site])));
  await page.route('**/api/sites/active', r => r.fulfill(json(site)));
  await page.route('**/api/telescopes/status/all', r => r.fulfill(json(telescopes)));
  await page.route('**/api/library/objects', r => r.fulfill(json(objects)));
  await page.route('**/api/library/sources', r => r.fulfill(json({ sources: [] })));
}

const setup = (page: Page) => page.getByRole('region', { name: 'Set up Nebulis' });
const popups = (page: Page) => page.getByRole('dialog').or(page.locator('.nbl-tour'));

test.describe('The first day', () => {
  test.beforeEach(async ({ page }) => { await mockAllRoutes(page); });

  test('skipping the location and telescope lands on Home with both still to do, and nothing opens over it', async ({ page }) => {
    await mockInstall(page);
    await mockFreshInstall(page);
    await page.route('**/api/preferences/support-ask', r => r.fulfill(json({ seenAt: null, due: false })));
    const skyRequests: string[] = [];
    page.on('request', r => { if (/^\/api\/(forecast|planner\/targets|sky-events|iss)/.test(new URL(r.url()).pathname)) skyRequests.push(r.url()); });

    await page.goto('/');
    await reachTelescopeStep(page);
    await page.getByRole('button', { name: 'Set up later' }).click();

    await expect(setup(page).getByText('0 of 2 done')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Tonight\'s sky appears here' })).toBeVisible();
    await expect(page.getByRole('link', { name: /plan my night/i })).toHaveCount(0);
    await expect(page.getByText(/Bortle/)).toHaveCount(0);
    await page.waitForTimeout(2000);
    await expect(popups(page)).toHaveCount(0);
    expect(skyRequests).toEqual([]);

    await setup(page).getByRole('button', { name: /take the tour/i }).click();
    await expect(page.getByText('Meet Nebulis')).toBeVisible();
  });

  test('saving the location ticks the step and brings the sky widgets in', async ({ page, context }) => {
    await mockInstall(page);
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 34.1, longitude: -118.2 });
    await page.route('**/api/settings', async r => {
      if (r.request().method() === 'PUT') await mockInstall(page, { located: true });
      await r.fallback();
    });
    await page.goto('/');
    await setup(page).getByRole('button', { name: 'Use my location' }).click();
    await expect(setup(page).getByText('1 of 2 done')).toBeVisible();
    await expect(page.getByText('Tonight\'s sky appears here')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /plan my night/i }).first()).toBeVisible();
  });

  test('Hide keeps the card away, and the panel then offers the location itself', async ({ page }) => {
    await mockInstall(page);
    await page.goto('/');
    await setup(page).getByRole('button', { name: 'Hide' }).click();
    await expect(setup(page)).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Add your location' })).toHaveAttribute('href', '/settings?tab=sky&section=sites');
    await page.reload();
    await expect(page.getByText('Tonight\'s sky appears here')).toBeVisible();
    await expect(setup(page)).toHaveCount(0);
  });

  test('someone with a location and pictures never sees the card, even with no telescope', async ({ page }) => {
    await mockInstall(page, { located: true, objects: [{ id: 'M31', name: 'M31', sessionCount: 1 }] });
    await page.goto('/');
    await expect(page.getByRole('link', { name: /plan my night/i }).first()).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(setup(page)).toHaveCount(0);
  });

  test('the profile menu opens the release notes and the tour', async ({ page }) => {
    await page.goto('/library');
    const menu = page.getByRole('button', { name: /profile & settings/i });
    await menu.click();
    await page.getByRole('button', { name: 'What\'s new' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await menu.click();
    await page.getByRole('button', { name: 'Take the tour' }).click();
    await expect(page.getByText('Meet Nebulis')).toBeVisible();
  });
});

test.describe('What\'s New after an update', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await page.route('**/api/meta/version', r => r.fulfill(json({ version: '2.0.0', shortVersion: '2.0', build: 233 })));
    let lastSeenVersion = '1.9.0';
    await page.route('**/api/preferences/last-seen-version', async r => {
      if (r.request().method() === 'PUT') lastSeenVersion = (JSON.parse(r.request().postData() || '{}') as { version: string }).version;
      await r.fulfill(json({ lastSeenVersion }));
    });
    await page.goto('/library');
    await expect(page.locator('h2:not(.sr-only)', { hasText: 'What\'s new in Nebulis 2.0' })).toBeVisible();
  });

  test('"Got it" ends it: no release history and no tour behind it', async ({ page }) => {
    await page.getByRole('button', { name: 'Got it' }).click();
    await page.waitForTimeout(1500);
    await expect(popups(page)).toHaveCount(0);
  });

  test('"View full release notes" opens them', async ({ page }) => {
    await page.getByRole('button', { name: /view full release notes/i }).click();
    await expect(page.locator('p:not(.sr-only)', { hasText: 'Release history' })).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(popups(page)).toHaveCount(0);
  });
});
