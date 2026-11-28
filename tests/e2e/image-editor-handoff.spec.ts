import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { mockAllRoutes, mockAdminAuth, json, ok } from './fixtures/mocks';

/**
 * The editor opens out of the viewer it was launched from and closes back into it. These pin what that hand-off
 * promises: the picture is shown at its own shape, the viewer steps aside while the editor is open and returns after,
 * and closing goes through the same path whatever started it.
 */

const sessionFile = {
  name: 'Stacked_M42.jpg', size: 1000, type: 'image', fileType: 'stacked', path: 'M42/Stacked_M42.jpg', exposure: null, filter: null,
  timestamp: null, date: '2024-03-15', frameCount: 60, isThumbnail: false, previewable: true, downloadUrl: '/api/library/file?path=M42/Stacked_M42.jpg',
};

const media = {
  counts: { all: 1, processed: 0, telescope: 1, nights: 1, sub: 0, project: 0, video: 0 },
  facets: { telescopes: [], filters: [], nights: [{ date: '2024-03-15', count: 1 }], formats: [] },
  groups: [{ key: '2024-03-15', label: '2024-03-15', date: '2024-03-15', telescope: null, count: 1, subCount: 0, frames: 60, exposure: null, integrationSec: null, pinned: false }],
  items: [{
    id: 'f1', kind: 'telescope', objectId: 'M42', name: 'Stacked_M42.jpg', date: '2024-03-15', telescope: null, exposure: null, filter: null,
    frameCount: 60, format: 'JPG', size: 1000, capturedAt: null, isFavorite: false, previewable: true, path: 'M42/Stacked_M42.jpg',
    thumbUrl: null, previewUrl: null, downloadUrl: sessionFile.downloadUrl, isImage: true, isFits: false, groupKey: '2024-03-15', file: sessionFile,
  }],
  total: 1, nextOffset: null,
};


/** Opens the editor over the viewer on a picture of the given size. */
async function openEditor(page: Page, width: number, height: number) {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  const picture = await sharp({ create: { width, height, channels: 3, background: { r: 100, g: 100, b: 100 } } })
    .jpeg().toBuffer();
  await page.route('**/api/library/file?path=**', r =>
    r.fulfill({ status: 200, contentType: 'image/jpeg', body: picture }));
  await page.route('**/api/library/image-edit/preview**', r =>
    r.fulfill({ status: 200, contentType: 'image/jpeg', body: picture }));
  await page.route('**/api/library/objects/*/media**', r => r.fulfill(json(ok(media))));
  await page.goto('/object/M42?view=media');
  await page.getByRole('button', { name: 'Telescope image, Mar 15, 2024' }).click();
  await page.getByRole('button', { name: 'Edit image' }).click();
  await expect(page.getByText('Edit Image', { exact: true })).toBeVisible();
  await expect(page.locator('[data-image-editor] canvas')).toBeVisible();
}

const canvasShape = (page: Page) => page.locator('[data-image-editor] canvas').evaluate(el => {
  const r = el.getBoundingClientRect();
  return Math.round((r.width / r.height) * 1000) / 1000;
});

test.describe('Image editor: hand-off with the viewer', () => {
  test('a wide picture is previewed at its own shape', async ({ page }) => {
    await openEditor(page, 900, 600);
    await expect.poll(() => canvasShape(page)).toBeCloseTo(1.5, 1);
  });

  // The stage is limited by its height here. A canvas sized from the padded box and then clamped by CSS came out about 7% wide.
  test('a tall picture is previewed at its own shape', async ({ page }) => {
    await openEditor(page, 600, 900);
    await expect.poll(() => canvasShape(page)).toBeCloseTo(600 / 900, 2);
  });

  /** The viewer's panel is the dialog that holds the lightbox pane. */
  const viewerOpacity = (page: Page) => page.evaluate(() => {
    const pane = document.querySelector('[data-lightbox-pane]');
    const panel = pane?.closest('[role="dialog"]');
    return panel ? Number(getComputedStyle(panel).opacity) : -1;
  });

  test('the viewer steps aside while the editor is open and comes back when it closes', async ({ page }) => {
    await openEditor(page, 600, 900);
    expect(await page.evaluate(() => document.body.hasAttribute('data-image-editing'))).toBe(true);
    await expect.poll(() => viewerOpacity(page)).toBe(0);

    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.locator('[data-image-editor]')).toBeHidden();
    expect(await page.evaluate(() => document.body.hasAttribute('data-image-editing'))).toBe(false);
    await expect.poll(() => viewerOpacity(page)).toBe(1);
  });

  test('Escape closes the editor and leaves the viewer open', async ({ page }) => {
    await openEditor(page, 600, 900);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-image-editor]')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Edit image' })).toBeVisible();
  });

  test('no copy of the picture is left over once the editor has settled', async ({ page }) => {
    await openEditor(page, 600, 900);
    await expect.poll(() => page.evaluate(() =>
      document.querySelector('[data-image-editor]')?.hasAttribute('data-ghost') ?? true)).toBe(false);
    expect(await page.locator('[data-image-editor] > img').count()).toBe(0);
  });
});
