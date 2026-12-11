import { test, expect } from '@playwright/test';
import { mockAllRoutes, json, ok } from './fixtures/mocks';

/**
 * An object's picture whose file is gone must not spin forever.
 *
 * The server repairs a dead path on read, but an older server returns it as-is.
 * The page used to retry once, get the same path back, and wait for an image
 * the browser would never request again, with no button to
 * escape (support, Dec 2026). It now gives up and shows the empty state.
 */
const DEAD = 'M42/processed/gone.jpeg';

test.describe('Object page: a picture whose file is gone', () => {
  test('stops spinning and offers a way to choose another', async ({ page }) => {
    await mockAllRoutes(page);
    let galleryReads = 0;
    await page.route('**/api/library/objects/M42/gallery-image', r => {
      galleryReads += 1;
      return r.fulfill(json(ok({ objectId: 'M42', galleryImage: DEAD, galleryCrop: null })));
    });
    await page.route(`**/api/library/file?path=${encodeURIComponent(DEAD)}**`, r => r.fulfill({ status: 404, body: 'Not found' }));

    await page.goto('/object/M42');

    await expect(page.getByText('No image yet')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Choose an image' })).toBeVisible();
    // One read, then the one retry: never a loop.
    expect(galleryReads).toBe(2);
  });
});
