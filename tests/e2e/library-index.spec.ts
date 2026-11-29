import { test, expect, type Page } from '@playwright/test';
import { json, mockAdminAuth, mockAllRoutes, ok } from './fixtures/mocks';

/**
 * The library index as the user meets it: a card next to the library path, a row in the nightly list, and a
 * one-line notice on Observations that appears only while it matters. Each test sets the server's status and
 * asserts the screen followed it, including the states where nothing should show.
 */
const SETTLED = {
  running: false, objectsTotal: 213, objectsIndexed: 213, filesIndexed: 40847, filesMissing: 0,
  lastQuickAt: '2026-11-08T03:00:00.000Z', lastFullAt: '2026-11-02T03:00:00.000Z',
  lastResult: 'ok', lastError: null, rootReachable: true, progress: null,
};

async function mockIndex(page: Page, status: Record<string, unknown>): Promise<{ rescans: () => number }> {
  let rescans = 0;
  await page.route('**/api/library/index-status', r => r.fulfill(json(ok({ ...SETTLED, ...status }))));
  await page.route('**/api/library/rescan', r => {
    rescans++;
    return r.fulfill(json(ok({ started: true, status: { ...SETTLED, ...status, running: true } })));
  });
  return { rescans: () => rescans };
}

test.describe('Library index', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await mockAdminAuth(page);
  });

  test('Storage > Location shows what the index holds and starts a rescan', async ({ page }) => {
    const index = await mockIndex(page, { filesMissing: 12 });
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Storage', exact: true }).click();

    const card = page.getByRole('heading', { name: 'Library index' });
    await expect(card).toBeVisible();
    await expect(page.getByText('213 of 213')).toBeVisible();
    await expect(page.getByText('40,847')).toBeVisible();
    await expect(page.getByText('12', { exact: true })).toBeVisible();
    await expect(page.getByText(/Missing files are left out of counts and lists/)).toBeVisible();

    await page.getByRole('button', { name: 'Rescan library' }).click();
    await expect(page.getByText('Scan started. It runs in the background.')).toBeVisible();
    expect(index.rescans()).toBe(1);
  });

  test('the Missing files figure opens a list of the files, grouped by object', async ({ page }) => {
    await mockIndex(page, { filesMissing: 3 });
    await page.route('**/api/library/missing-files', r => r.fulfill(json(ok({
      total: 3,
      files: [
        { objectId: 'M31', relPath: 'M31/2026-09-18_00-00-00/Stacked_127_M31.jpg', fileName: 'Stacked_127_M31.jpg', bytes: 2051494, missingSince: '2026-11-26T10:19:14.200Z' },
        { objectId: 'M31', relPath: 'M31/2026-09-19_00-00-00/Stacked_107_M31.jpg', fileName: 'Stacked_107_M31.jpg', bytes: 1048576, missingSince: '2026-11-26T10:19:14.200Z' },
        { objectId: 'M45', relPath: 'M45/2026-09-18_00-00-00/Stacked_127_M45.jpg', fileName: 'Stacked_127_M45.jpg', bytes: 2051494, missingSince: '2026-11-26T10:19:14.200Z' },
      ],
    }))));
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Storage', exact: true }).click();

    await page.getByRole('button', { name: /Missing files: 3/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Missing files' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('region', { name: 'M31' }).getByText('2 files')).toBeVisible();
    await expect(dialog.getByRole('region', { name: 'M45' }).getByText('M45/2026-09-18_00-00-00/Stacked_127_M45.jpg')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('the Missing files figure is not a button when nothing is missing', async ({ page }) => {
    await mockIndex(page, { filesMissing: 0 });
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Storage', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Library index' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Missing files/ })).toHaveCount(0);
  });

  test('the missing-files note stays hidden when nothing is missing', async ({ page }) => {
    await mockIndex(page, { filesMissing: 0 });
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Storage', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Library index' })).toBeVisible();
    await expect(page.getByText(/Missing files are left out of counts and lists/)).toHaveCount(0);
  });

  test('an unreachable library folder is explained on the card', async ({ page }) => {
    await mockIndex(page, { rootReachable: false, lastResult: 'unreachable' });
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Storage', exact: true }).click();
    await expect(page.getByText(/The library folder could not be read, so nothing was changed/)).toBeVisible();
  });

  test('the nightly maintenance list includes the index check', async ({ page }) => {
    await mockIndex(page, {});
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Storage', exact: true }).click();
    await page.getByRole('button', { name: 'Maintenance', exact: true }).click();
    await page.getByRole('button', { name: 'See which tasks will run' }).click();
    await expect(page.getByText('Library index check')).toBeVisible();
    await expect(page.getByText(/Compares your library folders with the index/)).toBeVisible();
  });

  test('the maintenance page has the overnight analysis switch, and it is off by default', async ({ page }) => {
    await mockIndex(page, {});
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Storage', exact: true }).click();
    await page.getByRole('button', { name: 'Maintenance', exact: true }).click();
    const row = page.getByText('Analyze unmeasured frames overnight');
    await expect(row).toBeVisible();
    const toggle = page.getByRole('switch', { name: 'Analyze unmeasured frames overnight' })
      .or(page.getByRole('button', { name: 'Analyze unmeasured frames overnight' }));
    await expect(toggle.first()).toHaveAttribute('aria-checked', 'false');
  });

  test('Observations shows progress while folders are still being indexed, then nothing', async ({ page }) => {
    await mockIndex(page, { objectsIndexed: 120, running: true, progress: { done: 120, total: 213 } });
    await page.goto('/observations');
    await expect(page.getByRole('status').filter({ hasText: 'Indexing library: 120 of 213 folders' })).toBeVisible();

    await page.unroute('**/api/library/index-status');
    await page.route('**/api/library/index-status', r => r.fulfill(json(ok(SETTLED))));
    await page.reload();
    await expect(page.getByText(/Indexing library/)).toHaveCount(0);
    await expect(page.getByText(/Library folder not reachable/)).toHaveCount(0);
  });

  test('Observations says so when the library folder cannot be reached', async ({ page }) => {
    await mockIndex(page, { rootReachable: false, lastResult: 'unreachable' });
    await page.goto('/observations');
    await expect(page.getByText('Library folder not reachable. Showing the last known contents.')).toBeVisible();
  });
});

