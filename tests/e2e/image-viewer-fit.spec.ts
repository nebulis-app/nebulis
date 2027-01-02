import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, MOCK, ok } from './fixtures/mocks';

/**
 * The viewer's default "Fit" must actually fit.
 *
 * This regressed once in a way that no type or lint check could catch: the
 * observation viewer is mounted closed and returns null until opened, so a
 * mount-time measurement of the image pane found nothing, never re-ran, and
 * left the pane size at zero. Fit zoom fell back to 1, and the toolbar read
 * "Fit" while the image sat at 100% and overflowed the frame.
 *
 * Asserting on the rendered geometry is the only thing that catches that, so
 * these tests measure real boxes in a real browser.
 */

// A 1200x1800 portrait image, the rough shape of a stacked frame and far
// larger than the viewer pane, so an unfitted image visibly overflows.
const WIDE = 1200;
const TALL = 1800;

function pngResponse() {
  // Solid-color PNG scaled by the browser to WIDE x TALL via intrinsic size
  // is not possible, so serve an SVG instead: it has a real intrinsic size and
  // `naturalWidth`/`naturalHeight` report it.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDE}" height="${TALL}">`
    + `<rect width="100%" height="100%" fill="#123"/></svg>`;
  return { status: 200, contentType: 'image/svg+xml', body: svg };
}

const FILE = {
  name: 'Stacked_295_NGC 1432_10.0s_IRCUT_20250811-052608.jpg',
  size: 5_242_880,
  type: 'image' as const,
  fileType: 'stacked' as const,
  path: 'NGC1432/Stacked_295.jpg',
  exposure: '10.0s',
  filter: 'IRCUT',
  timestamp: '2025-08-11T05:26:08',
  date: '2024-03-15',
  frameCount: 295,
  isThumbnail: false,
  previewable: true,
  downloadUrl: '/api/library/file?path=NGC1432/Stacked_295.jpg',
  thumbUrl: '/api/library/file/thumbnail?path=NGC1432/Stacked_295.jpg',
};

async function openViewer(page: Page, file: object = FILE, pictures = () => page.route('**/api/library/file**', r => r.fulfill(pngResponse()))) {
  await mockAllRoutes(page);

  await page.route('**/api/library/observations/**', r => r.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(ok({
      ...MOCK.observationDetail,
      files: [file],
      stackedCount: 1,
      fitsCount: 0,
      subFrameCount: 0,
      processedCount: 0,
    })),
  }));

  // Both the full image and the thumbnail resolve to the same oversized asset.
  await pictures();

  await page.goto('/observations/M42/2024-03-15');

  // Open the viewer by clicking the stacked image tile.
  // Not `img[src*="NGC1432"]` alone: the session hero draws a blurred, decorative
  // copy of the same frame behind the whole panel, and it comes first in the DOM,
  // so a bare src match resolves to something that is not clickable.
  const tile = page.locator('img[src*="NGC1432"]:not([aria-hidden="true"])').first();
  await tile.waitFor({ state: 'visible', timeout: 10_000 });
  await tile.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('Image viewer fit', () => {
  test('the image fits inside its pane on open', async ({ page }) => {
    const dialog = await openViewer(page);

    const img = dialog.locator('img[alt]:not([aria-hidden="true"])').first();
    await expect(img).toBeVisible();

    // Let the load handler and the resulting measurement settle.
    await expect
      .poll(async () => (await img.boundingBox())?.width ?? 0, { timeout: 5000 })
      .toBeGreaterThan(0);

    const imgBox = await img.boundingBox();
    const paneBox = await dialog.locator('[data-lightbox-pane]').boundingBox();
    expect(imgBox).not.toBeNull();
    expect(paneBox).not.toBeNull();

    // One pixel of tolerance for subpixel rounding.
    expect(imgBox!.width).toBeLessThanOrEqual(paneBox!.width + 1);
    expect(imgBox!.height).toBeLessThanOrEqual(paneBox!.height + 1);
  });

  test('fit never scales an image beyond 100%', async ({ page }) => {
    const dialog = await openViewer(page);
    const img = dialog.locator('img[alt]:not([aria-hidden="true"])').first();
    await expect
      .poll(async () => (await img.boundingBox())?.width ?? 0, { timeout: 5000 })
      .toBeGreaterThan(0);

    const box = await img.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(WIDE + 1);
    expect(box!.height).toBeLessThanOrEqual(TALL + 1);
  });

  test('the zoom readout reports true scale, not pane fraction', async ({ page }) => {
    const dialog = await openViewer(page);
    const img = dialog.locator('img[alt]:not([aria-hidden="true"])').first();
    await expect
      .poll(async () => (await img.boundingBox())?.width ?? 0, { timeout: 5000 })
      .toBeGreaterThan(0);

    // 1:1 must render the image at its natural pixel size.
    await dialog.getByRole('button', { name: 'Zoom options' }).click();
    await page.getByRole('menuitem', { name: '100%' }).click();

    await expect
      .poll(async () => Math.round((await img.boundingBox())?.width ?? 0), { timeout: 5000 })
      .toBe(WIDE);
  });
});

test.describe('Image viewer at 100%', () => {
  // The viewer opens on a copy of at most 2048 px; the file is larger.
  const svg = (w: number, h: number) => ({ status: 200, contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#123"/></svg>` });

  test('shows the pixels of the file, not of the smaller copy, and Details gives the size of the file', async ({ page }) => {
    const full: string[] = [];
    const size = () => page.route('**/api/books/picture-size**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ width: 2160, height: 3840 })) }));
    const dialog = await openViewer(page, { ...FILE, previewUrl: '/api/library/file/thumbnail?w=2048&h=2048&path=NGC1432/Stacked_295.jpg' }, async () => {
      await size();
      await page.route('**/api/library/file**', r => {
        const isCopy = r.request().url().includes('/thumbnail');
        if (!isCopy) full.push(r.request().url());
        return r.fulfill(isCopy ? svg(1152, 2048) : svg(2160, 3840));
      });
    });
    const img = dialog.locator('img[alt]:not([aria-hidden="true"])').first();
    await expect.poll(async () => (await img.boundingBox())?.width ?? 0).toBeGreaterThan(0);
    // Opening stays quick: the full file is not asked for until someone zooms in.
    expect(full).toEqual([]);

    await dialog.getByRole('button', { name: 'Zoom options' }).click();
    await page.getByRole('menuitem', { name: '100%' }).click();
    await expect.poll(async () => Math.round((await img.boundingBox())?.width ?? 0)).toBe(2160);
    await expect.poll(() => full.length).toBeGreaterThan(0);
    await expect(dialog.locator('[data-full-picture]')).toHaveCSS('opacity', '1');

    await dialog.getByRole('button', { name: 'Details' }).click();
    await expect(dialog.getByText('2,160 × 3,840 px')).toBeVisible();
  });
});
