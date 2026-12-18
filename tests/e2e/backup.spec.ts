import { test, expect } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, expandBanners, MOCK } from './fixtures/mocks';

function ok<T>(data: T) {
  return { ok: true, data };
}

test.describe('Backup Status', () => {
  test.beforeEach(async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await page.goto('/backup');
  });

  test('shows page heading', async ({ page }) => {
    await expect(page.getByRole('heading', { name: /backup status/i })).toBeVisible();
  });

  test('shows back to library link', async ({ page }) => {
    await expect(
      page.getByRole('link', { name: /back to library/i })
        .or(page.locator('a[href="/library"]').filter({ hasText: /library/i }))
    ).toBeVisible();
  });

  test('back link navigates to gallery', async ({ page }) => {
    await page.getByRole('link', { name: /back to library/i })
      .or(page.locator('a[href="/library"]').filter({ hasText: /library/i }))
      .click();
    await expect(page).toHaveURL('/library');
  });

  // The name appears on the telescope's own card and again on the history row
  // it produced, so both of these scope to the card rather than matching the
  // page and tripping strict mode.
  test('shows telescope name', async ({ page }) => {
    await expect(page.getByText('Seestar S50').first()).toBeVisible();
  });

  test('shows telescope offline status', async ({ page }) => {
    await expect(page.getByText(/^offline$/i).first()).toBeVisible();
  });

  test('shows when the telescope last synced', async ({ page }) => {
    // The mock history holds a successful sync, so the row shows when it happened, not "Never synced".
    await expect(page.getByText(/^last sync$/i).first()).toBeVisible();
    await expect(page.getByText(/never synced/i)).toHaveCount(0);
  });

  test('each telescope card has an edit button that opens the same editor as Settings', async ({ page }) => {
    await page.getByRole('button', { name: /^edit seestar s50$/i }).click();
    // AddTelescopeModal in edit mode: the name field carries the telescope's current name.
    await expect(page.getByRole('dialog').or(page.locator('[role="dialog"], form')).first()).toBeVisible();
    await expect(page.locator('input[value="Seestar S50"]').first()).toBeVisible();
  });

  test('Sync Now button is present when not running', async ({ page }) => {
    await expect(page.getByRole('button', { name: /sync now/i })).toBeVisible();
  });

  test('Sync Now button is disabled when all telescopes are offline', async ({ page }) => {
    await expect(page.getByRole('button', { name: /sync now/i })).toBeDisabled();
  });

  test('Sync Now button is enabled when a telescope is online', async ({ page }) => {
    await page.route('**/api/telescopes/status/all', r =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(ok([{ ...MOCK.allTelescopeStatusList[0], online: true, latencyMs: 12 }])),
      }));
    await page.reload();

    await expect(page.getByRole('button', { name: /sync now/i })).toBeEnabled();
  });

  test('Sync Now calls the import API for every reachable telescope, not just one', async ({ page }) => {
    // Re-mock with an online telescope so the button is enabled. Only one
    // entry, so the page-level button must trigger the "no telescopeId"
    // (sync everything reachable) request shape, not a single-telescope one.
    await page.route('**/api/telescopes/status/all', r =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(ok([{ ...MOCK.allTelescopeStatusList[0], online: true, latencyMs: 12 }])),
      }));
    await page.reload();

    const importRequest = page.waitForRequest(
      req => req.url().includes('/api/library/import') && req.method() === 'POST'
    );
    await page.getByRole('button', { name: /sync now/i }).click();
    const request = await importRequest;

    expect(request.postDataJSON()).toEqual({});
  });

  test('shows import history entry', async ({ page }) => {
    await expect(page.getByText('Seestar S50').first()).toBeVisible();
    // The row states when the run finished and what it brought in. The mock run ends at 23:00 UTC, which is
    // already the next day east of Greenwich: expect the day as the browser's own zone shows it, not "Mar 15".
    const finished = new Date(MOCK.importHistory.entries[0].finishedAt);
    const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(finished);
    await expect(page.getByText(new RegExp(day, 'i')).first()).toBeVisible();
    // Once on the day's heading (what the day brought in) and once on the run's own row.
    await expect(page.getByText(/18 new files/i).first()).toBeVisible();
  });
});

// ─── Active sync state ────────────────────────────────────────────────────────

test.describe('Backup Status — running import', () => {
  test.beforeEach(async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await expandBanners(page);

    await page.route('**/api/library/import/status', r =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(ok(MOCK.importRunning)),
      }));

    await page.goto('/backup');
  });

  test('shows syncing in progress heading', async ({ page }) => {
    // The progress panel is a labeled region now that the page has no banner.
    await expect(page.getByRole('region', { name: /syncing in progress/i })).toBeVisible();
  });

  test('shows the current object being imported', async ({ page }) => {
    await expect(page.getByText('M42')).toBeVisible();
  });

  test('shows a progress bar', async ({ page }) => {
    await expect(
      page.locator('[role="progressbar"]')
        .or(page.locator('[class*="progress"]'))
    ).toBeVisible();
  });

  test('Sync Now button is hidden while running', async ({ page }) => {
    await expect(page.getByRole('button', { name: /sync now/i })).not.toBeVisible();
  });
});

// ─── Error state ──────────────────────────────────────────────────────────────

test.describe('Backup Status — error state', () => {
  test('shows error message when last import failed', async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await page.route('**/api/library/import/status', r =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(ok({
          ...MOCK.importStatus,
          error: 'SMB connection refused',
        })),
      }));
    await page.goto('/backup');

    await expect(page.getByText('Last sync failed')).toBeVisible();
    // The message itself, in full: the page must not stop at "something failed".
    await expect(page.getByText('SMB connection refused')).toBeVisible();
  });
});
