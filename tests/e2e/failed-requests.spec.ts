import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, mockRoute, mockRouteError } from './fixtures/mocks';

/**
 * A request that failed is not an empty answer. Each screen here used to state something false when the server
 * answered 500: no nights, no telescope, nothing up tonight, an observation deleted.
 */
// Anchored: `**/api/journal**` also matches Vite's own module at /src/lib/api/journal.ts.
const JOURNAL = /^https?:\/\/[^/]+\/api\/journal/;
const FAILED = 'This could not be loaded';

async function open(page: Page, path: string, failing: (string | RegExp)[], status = 500) {
  await mockAllRoutes(page);
  await mockAdminAuth(page);
  await mockRoute(page, '**/api/library/objects/M42/integration/filters**', { totalExposureSec: 0, totalFrames: 0, unreadableFrames: 0, filters: [] });
  await mockRoute(page, '**/api/library/objects/M42/frame-analysis/nights**', { nights: [] });
  await mockRoute(page, '**/api/library/objects/M42/stacked-images**', []);
  for (const pattern of failing) await mockRouteError(page, pattern, 'disk I/O error', status);
  await page.goto(path);
}
const failure = (page: Page) => page.getByRole('alert').filter({ hasText: FAILED });

test('the object page does not count no nights when its nights could not be read', async ({ page }) => {
  await open(page, '/object/M42', ['**/api/library/objects/M42/sessions']);
  await expect(failure(page)).toBeVisible();
  await expect(page.getByText('Not yet processed')).toHaveCount(0);
});

test('the object page says so when the library list could not be read', async ({ page }) => {
  await open(page, '/object/M42', ['**/api/library/objects']);
  await expect(failure(page)).toBeVisible();
  await expect(page.getByText('Not yet processed')).toHaveCount(0);
});

test('an object with no nights of its own still opens', async ({ page }) => {
  await open(page, '/object/M42', ['**/api/library/objects/M42/sessions'], 404);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(failure(page)).toHaveCount(0);
});

for (const [name, path, failing] of [
  ['object', '/print/object/M42', '**/api/library/observations'],
  ['logbook', '/print/logbook', JOURNAL],
  ['night', '/print/night/M42/2024-03-15', '**/api/library/observations/**'],
  ['story', '/print/story/M42', '**/api/library/observations'],
] as const) {
  test(`the ${name} printout cannot be printed when its data could not be read`, async ({ page }) => {
    await open(page, path, [failing]);
    await expect(failure(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Print / PDF' })).toBeDisabled();
  });
}

test('the Logbook does not call itself empty', async ({ page }) => {
  await open(page, '/logbook', [JOURNAL]);
  await expect(failure(page)).toBeVisible();
});

test('Explore does not say nothing is up', async ({ page }) => {
  await open(page, '/explore', ['**/api/explore/best-tonight**', '**/api/explore/rig-tonight**']);
  await expect(failure(page)).toBeVisible();
  await expect(page.getByText('Nothing worth imaging is up')).toHaveCount(0);
});

test('Control does not ask for a telescope', async ({ page }) => {
  await open(page, '/control', ['**/api/telescopes']);
  await expect(failure(page)).toBeVisible();
  await expect(page.getByText('Add a telescope to use Control')).toHaveCount(0);
});

test('the Telescopes settings say the list could not be read', async ({ page }) => {
  await open(page, '/settings?tab=hardware', ['**/api/telescopes']);
  await expect(failure(page)).toBeVisible();
});

test('Backup does not say it never synced or has no telescope', async ({ page }) => {
  await open(page, '/backup', ['**/api/library/import/status', '**/api/library/import/history**', '**/api/telescopes/status/all']);
  await expect(failure(page).first()).toBeVisible();
  await expect(page.getByText('No sync has run yet')).toHaveCount(0);
  await expect(page.getByText('No telescope is set up yet')).toHaveCount(0);
});

test('the Forecast does not blame the location', async ({ page }) => {
  await open(page, '/forecast', ['**/api/forecast**']);
  await expect(failure(page)).toBeVisible();
  await expect(page.getByText(/location is set/i)).toHaveCount(0);
});

test('the Forecast does not ask for a location it could not read', async ({ page }) => {
  await open(page, '/forecast', ['**/api/sites', '**/api/sites/active']);
  await expect(failure(page)).toBeVisible();
});

test('an observation that could not be read is not called deleted, and loads on Try again', async ({ page }) => {
  await open(page, '/observations/M42/2024-03-15', ['**/api/library/observations/M42/2024-03-15']);
  await expect(failure(page)).toBeVisible();
  await expect(page.getByText('may have been deleted')).toHaveCount(0);
  await page.unroute('**/api/library/observations/M42/2024-03-15');
  await failure(page).getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(failure(page)).toHaveCount(0);
});

test('an observation the server does not have says it may be deleted', async ({ page }) => {
  await open(page, '/observations/M42/2024-03-15', ['**/api/library/observations/M42/2024-03-15'], 404);
  await expect(page.getByText('may have been deleted')).toBeVisible();
});
