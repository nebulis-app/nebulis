import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { mockAllRoutes, mockAdminAuth, json, ok } from './fixtures/mocks';

/**
 * Marks in the image editor's Marks tab: a pointer with a label, color and size that is placed on the picture, dragged,
 * and saved with it. The same tool as the Mac app's editor. The canvas pixels and the save request are what is observed.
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

/** Whether any pixel in a region of the preview (fractions of the canvas, centered on x, y) is the default yellow mark color. */
async function hasYellowNear(page: Page, x: number, y: number): Promise<boolean> {
  return page.locator('[data-image-editor] canvas').evaluate((el, at) => {
    const canvas = el as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    const half = 0.07;
    const rx = Math.max(0, Math.floor((at.x - half) * canvas.width));
    const ry = Math.max(0, Math.floor((at.y - half) * canvas.height));
    const rw = Math.min(canvas.width - rx, Math.floor(2 * half * canvas.width));
    const rh = Math.min(canvas.height - ry, Math.floor(2 * half * canvas.height));
    const { data } = ctx.getImageData(rx, ry, rw, rh);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! > 200 && data[i + 1]! > 170 && data[i + 2]! < 120) return true;
    }
    return false;
  }, { x, y });
}

test.describe('Image editor: marks', () => {
  let saveBody = '';

  test.beforeEach(async ({ page }) => {
    saveBody = '';
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    const gray = await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 100, g: 100, b: 100 } } })
      .jpeg().toBuffer();
    await page.route('**/api/library/file?path=**', r =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: gray }));
    await page.route('**/api/library/image-edit/preview**', r =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: gray }));
    await page.route('**/api/library/objects/*/media**', r => r.fulfill(json(ok(media))));
    await page.route('**/api/library/image-edit', r => {
      saveBody = r.request().postData() ?? '';
      return r.fulfill(json(ok({ kind: 'telescope', path: 'M42/Stacked_M42.jpg', bytes: 1 })));
    });
    await page.goto('/object/M42?view=media');
    await page.getByRole('button', { name: 'Telescope image, Mar 15, 2024' }).click();
    await page.getByRole('button', { name: 'Edit image' }).click();
    await expect(page.getByText('Edit Image', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Marks', exact: true }).click();
    await expect(page.locator('[data-image-editor] canvas')).toBeVisible();
  });

  test('Add mark puts a yellow crosshair in the middle, and the list names it by its label', async ({ page }) => {
    expect(await hasYellowNear(page, 0.5, 0.5)).toBe(false);
    await page.getByRole('button', { name: 'Add mark' }).click();
    await expect.poll(() => hasYellowNear(page, 0.5, 0.5)).toBe(true);

    await expect(page.locator('[data-mark-row]')).toContainText('Mark 1');
    await page.getByLabel('Label').fill('Wolf');
    await expect(page.locator('[data-mark-row]')).toContainText('Wolf');
  });

  test('a mark is dragged by its crosshair', async ({ page }) => {
    await page.getByRole('button', { name: 'Add mark' }).click();
    await expect.poll(() => hasYellowNear(page, 0.5, 0.5)).toBe(true);

    const box = (await page.locator('[data-image-editor] canvas').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25, { steps: 6 });
    await page.mouse.up();

    await expect.poll(() => hasYellowNear(page, 0.25, 0.25)).toBe(true);
    expect(await hasYellowNear(page, 0.5, 0.5)).toBe(false);
  });

  test('a new mark starts with the style, size and color of the one before', async ({ page }) => {
    await page.getByRole('button', { name: 'Add mark' }).click();
    await page.getByRole('button', { name: 'Corner' }).click();
    await page.getByRole('button', { name: 'Red' }).click();

    await page.getByRole('button', { name: 'Add mark' }).click();
    await expect(page.locator('[data-mark-row]')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Corner' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Red' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('Remove takes a mark off the picture', async ({ page }) => {
    await page.getByRole('button', { name: 'Add mark' }).click();
    await expect.poll(() => hasYellowNear(page, 0.5, 0.5)).toBe(true);
    await page.getByRole('button', { name: 'Remove this mark' }).click();
    await expect(page.locator('[data-mark-row]')).toHaveCount(0);
    await expect.poll(() => hasYellowNear(page, 0.5, 0.5)).toBe(false);
  });

  test('saving with only a mark sends it as the overlay picture', async ({ page }) => {
    await page.getByRole('button', { name: 'Add mark' }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => saveBody.length).toBeGreaterThan(0);
    expect(saveBody).toContain('name="overlay"');
    expect(saveBody).toContain('image/png');
  });

  test('saving with no mark and no text sends no overlay', async ({ page }) => {
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => saveBody.length).toBeGreaterThan(0);
    expect(saveBody).not.toContain('name="overlay"');
  });
});
