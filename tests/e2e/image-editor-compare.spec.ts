import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { mockAllRoutes, mockAdminAuth, json, ok } from './fixtures/mocks';

/**
 * The Original chip on the picture in the image editor: hold it to see the picture without the tone adjustments. It is
 * not there until there is an adjustment to compare, it sits on the picture's own corner, and letting go brings the
 * adjustments back.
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



/** The red channel of the middle of the preview. The picture is flat gray, so this is the picture's brightness. */
const centerRed = (page: Page) => page.locator('[data-image-editor] canvas').evaluate(el => {
  const canvas = el as HTMLCanvasElement;
  return canvas.getContext('2d')!.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data[0]!;
});

test.describe('Image editor: Original chip', () => {
  test.beforeEach(async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    const picture = await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 100, g: 100, b: 100 } } })
      .jpeg().toBuffer();
    await page.route('**/api/library/file?path=**', r =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: picture }));
    await page.route('**/api/library/image-edit/preview**', r =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: picture }));
    await page.route('**/api/library/objects/*/media**', r => r.fulfill(json(ok(media))));
    await page.goto('/object/M42?view=media');
    await page.getByRole('button', { name: 'Telescope image, Mar 15, 2024' }).click();
    await page.getByRole('button', { name: 'Edit image' }).click();
    await expect(page.locator('[data-image-editor] canvas')).toBeVisible();
  });

  test('is there from the start, dimmed until something has been adjusted', async ({ page }) => {
    const chip = page.locator('[data-compare-chip]');
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute('aria-disabled', 'true');
    await page.getByLabel('Brightness').fill('60');
    await expect(chip).toHaveAttribute('aria-disabled', 'false');
    await page.getByLabel('Brightness').fill('0');
    await expect(chip).toHaveAttribute('aria-disabled', 'true');
  });

  test('stays out of the other tools until there is something to compare', async ({ page }) => {
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await expect(page.locator('[data-compare-chip]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Adjust', exact: true }).click();
    await page.getByLabel('Brightness').fill('60');
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await expect(page.locator('[data-compare-chip]')).toBeVisible();
  });

  test('sits on the picture, and holding it shows the original', async ({ page }) => {
    const original = await centerRed(page);
    await page.getByLabel('Brightness').fill('60');
    const chip = page.locator('[data-compare-chip]');
    await expect(chip).toBeVisible();
    await expect.poll(() => centerRed(page)).toBeGreaterThan(original + 20);

    // On the picture's own top-left corner, not out in the stage beside it.
    const canvasBox = (await page.locator('[data-image-editor] canvas').boundingBox())!;
    const chipBox = (await chip.boundingBox())!;
    expect(chipBox.x).toBeGreaterThanOrEqual(canvasBox.x);
    expect(chipBox.y).toBeGreaterThanOrEqual(canvasBox.y);
    expect(chipBox.x).toBeLessThan(canvasBox.x + 40);
    expect(chipBox.y).toBeLessThan(canvasBox.y + 40);

    await page.mouse.move(chipBox.x + chipBox.width / 2, chipBox.y + chipBox.height / 2);
    await page.mouse.down();
    await expect.poll(() => centerRed(page)).toBe(original);
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.up();
    await expect.poll(() => centerRed(page)).toBeGreaterThan(original + 20);
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
  });

  test('there is one, on the picture, and none in the tool column', async ({ page }) => {
    const chips = page.getByRole('button', { name: 'Hold to compare' });
    await expect(chips).toHaveCount(1);
    const canvasBox = (await page.locator('[data-image-editor] canvas').boundingBox())!;
    const chipBox = (await chips.boundingBox())!;
    expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(canvasBox.x + canvasBox.width);
  });
});
