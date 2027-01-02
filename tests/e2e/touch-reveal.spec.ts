import { test, expect } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, json, ok } from './fixtures/mocks';

/** A tablet: wide enough for the desktop layout, with no hover. */
test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 1366 } });

const picture = {
  id: 'proc-1', objectId: 'M42', date: '2024-03-15', filename: 'stacked.jpg', originalName: 'stacked.jpg', title: '', notes: '',
  size: 1000, mimeType: 'image/jpeg', uploadedAt: '2024-03-16T00:00:00Z', url: '/api/library/file?path=M42/processed/stacked.jpg',
  path: 'M42/processed/stacked.jpg', thumbUrl: null, runId: null, source: 'upload', runDates: null,
};

test('the buttons on a processed image show without hovering, and pressing one does only that', async ({ page }) => {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  await page.route('**/api/library/objects/*/processed-images', r => r.fulfill(json(ok([picture]))));
  await page.goto('/object/M42');

  const remove = page.getByRole('button', { name: 'Delete', exact: true }).first();
  await remove.scrollIntoViewIfNeeded();
  // The layer the buttons sit on is what was hidden.
  const layer = remove.locator('xpath=ancestor::div[contains(@class,"inset-0")][1]');
  await expect(layer).toHaveCSS('opacity', '1');
  // And it does not dim the picture underneath.
  await expect(layer).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await remove.tap();
  await expect(page.getByRole('dialog')).toHaveCount(1);
});
