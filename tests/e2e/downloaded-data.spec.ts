/**
 * Settings > Storage > Cleanup lists what the app has downloaded or built and can fetch or build again. Every row has a
 * Clear button, and a source with nothing in it is not listed.
 */
import { test, expect } from '@playwright/test';
import { mockAllRoutes, json, ok } from './fixtures/mocks';

const SOURCES = [
  { id: 'skyTiles', bytes: 0, files: 0, newestMs: null, limitBytes: 536_870_912 },
  { id: 'surveyTiles', bytes: 117_000_000, files: 40, newestMs: Date.UTC(2026, 11, 1), limitBytes: null },
  { id: 'resizedPictures', bytes: 1_400_000_000, files: 3000, newestMs: Date.UTC(2026, 10, 20), limitBytes: null },
  { id: 'thumbnails', bytes: 121_000_000, files: 700, newestMs: Date.UTC(2026, 11, 4), limitBytes: null },
];

test('Cleanup lists only data that can be cleared, and leaves out an empty source', async ({ page }) => {
  await mockAllRoutes(page);
  let cleared: string | null = null;
  await page.route('**/api/storage/cleanup', r => r.fulfill(json(ok({ subframes: { files: 0, bytes: 0, objects: 0, staleRecords: 0, topObjects: [] } }))));
  await page.route('**/api/storage/downloaded-data', r => r.fulfill(json(ok({ sources: SOURCES }))));
  await page.route('**/api/storage/downloaded-data/*', r => {
    cleared = r.request().url().split('/').pop() ?? null;
    return r.fulfill(json(ok({ freedBytes: 117_000_000, files: 40 })));
  });
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto('/settings?tab=storage&section=cleanup');

  await expect(page.getByRole('heading', { name: 'Downloaded data' })).toBeVisible();
  await expect(page.getByText('Sky map tiles')).toHaveCount(0);
  await expect(page.getByText('Resized catalog pictures')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Clear / })).toHaveCount(3);

  await page.getByRole('button', { name: 'Clear Framing and mosaic pictures' }).click();
  const confirm = page.getByRole('dialog', { name: 'Downloaded data' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText(/Cleared Framing and mosaic pictures and freed/)).toBeVisible();
  expect(cleared).toBe('surveyTiles');
});

test('a failed read says so and offers Retry, instead of loading forever', async ({ page }) => {
  await mockAllRoutes(page);
  let fail = true;
  await page.route('**/api/storage/cleanup', r => r.fulfill(json(ok({ subframes: { files: 0, bytes: 0, objects: 0, staleRecords: 0, topObjects: [] } }))));
  await page.route('**/api/storage/downloaded-data', r => (fail
    ? r.fulfill(json({ ok: false, error: { code: 'INTERNAL', message: 'disk' } }, 500))
    : r.fulfill(json(ok({ sources: SOURCES })))));
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto('/settings?tab=storage&section=cleanup');

  const section = page.locator('section[data-setting-label="Downloaded data"]');
  await expect(section.getByText('Could not read the space used on disk.')).toBeVisible();
  fail = false;
  await section.getByRole('button', { name: 'Retry' }).click();
  await expect(section.getByText('Resized catalog pictures')).toBeVisible();
});
