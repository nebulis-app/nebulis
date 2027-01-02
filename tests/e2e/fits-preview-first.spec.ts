import { test, expect, type Locator, type Page } from '@playwright/test';
import { mockAllRoutes, MOCK, ok } from './fixtures/mocks';

/**
 * Opening a FITS frame in the viewer shows the server's preview picture straight away. The real frame is a download of
 * tens of megabytes that is then decoded on the page's main thread, so it is only fetched once zoom or stretch asks for
 * more than a JPEG can give. These count the requests that reach the mocked server.
 */

const W = 540;
const H = 960;
const FRAME = 'M42/Stacked_M42_2024-03-15.fit';
const SECOND = 'M42/Second_M42_2024-03-15.fit';
const PREVIEW = `/api/library/fits-thumbnail?v=v4&size=preview&path=${encodeURIComponent(FRAME)}`;
const THUMB = `/api/library/fits-thumbnail?v=v4&path=${encodeURIComponent(FRAME)}`;

/** A valid 16-bit FITS frame with a soft gradient, enough for the viewer to decode and stretch. */
function fitsFrame(): Buffer {
  const card = (text: string) => text.padEnd(80, ' ');
  const header = [
    card('SIMPLE  =                    T'),
    card('BITPIX  =                   16'),
    card('NAXIS   =                    2'),
    card(`NAXIS1  = ${String(W).padStart(20)}`),
    card(`NAXIS2  = ${String(H).padStart(20)}`),
    card('BZERO   =                32768'),
    card('BSCALE  =                    1'),
    card('END'),
  ].join('');
  const headerBlock = Buffer.alloc(Math.ceil(header.length / 2880) * 2880, 0x20);
  headerBlock.write(header, 0, 'ascii');
  const dataBlock = Buffer.alloc(Math.ceil((W * H * 2) / 2880) * 2880);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      dataBlock.writeInt16BE(((x + y) % 2000) - 1000, (y * W + x) * 2);
    }
  }
  return Buffer.concat([headerBlock, dataBlock]);
}

const FILE = {
  name: 'Stacked_M42_2024-03-15.fit', size: 1_048_576, type: 'fits' as const, fileType: 'stacked' as const,
  path: FRAME, exposure: '10.0s', filter: 'IRCUT', timestamp: '2024-03-15T22:30:00', date: '2024-03-15', frameCount: 120,
  isThumbnail: false, previewable: true,
  downloadUrl: `/api/library/file?path=${encodeURIComponent(FRAME)}`,
  thumbUrl: THUMB,
  previewUrl: PREVIEW,
};

/** A session normally has a picture of the stack too. Without one the page's hero would download the .fit itself. */
const JPG = {
  name: 'Stacked_M42_2024-03-15.jpg', size: 2_097_152, type: 'image' as const, fileType: 'stacked' as const,
  path: 'M42/Stacked_M42_2024-03-15.jpg', exposure: '10.0s', filter: 'IRCUT', timestamp: '2024-03-15T22:30:00',
  date: '2024-03-15', frameCount: 120, isThumbnail: false, previewable: true,
  downloadUrl: '/api/library/file/jpg-stack.jpg',
  thumbUrl: '/api/library/file/thumbnail?path=M42%2FStacked_M42_2024-03-15.jpg',
};

async function openViewer(page: Page, opts: { secondFrame?: boolean; slowSecondHeader?: number; width?: number; height?: number } = {}) {
  const { width = W, height = H } = opts;
  const counts = { frame: 0, preview: 0, headers: 0 };
  await mockAllRoutes(page);
  const detail = JSON.stringify(ok({
    ...MOCK.observationDetail, files: opts.secondFrame
      ? [JPG, FILE, { ...FILE, name: 'Second_M42_2024-03-15.fit', path: SECOND, timestamp: '2024-03-15T22:40:00',
          downloadUrl: `/api/library/file?path=${encodeURIComponent(SECOND)}`,
          thumbUrl: THUMB.replace(encodeURIComponent(FRAME), encodeURIComponent(SECOND)),
          previewUrl: PREVIEW.replace(encodeURIComponent(FRAME), encodeURIComponent(SECOND)) }]
      : [JPG, FILE],
    stackedCount: 1, fitsCount: opts.secondFrame ? 2 : 1, subFrameCount: 0, processedCount: 0,
  }));
  await page.route('**/api/observations/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: detail }));
  await page.route('**/api/library/observations/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: detail }));
  const svg = (w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#234"/></svg>`;
  // The server's preview has the frame's own shape, its long side `size` pixels, with no black bars.
  const previewShape = (size: number) => {
    const scale = size / Math.max(width, height);
    return svg(Math.round(width * scale), Math.round(height * scale));
  };
  await page.route('**/api/library/fits-thumbnail**', r => {
    const isPreview = r.request().url().includes('size=preview');
    if (isPreview) counts.preview++;
    return r.fulfill({ status: 200, contentType: 'image/svg+xml', body: isPreview ? previewShape(1024) : svg(135, 240) });
  });
  const frame = fitsFrame();
  await page.route('**/api/library/file/**', r => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg(100, 100) }));
  await page.route(/\/api\/library\/file\?path=/, r => {
    counts.frame++;
    return r.fulfill({ status: 200, contentType: 'application/octet-stream', body: frame });
  });
  await page.route('**/api/library/headers**', async r => {
    counts.headers++;
    if (opts.slowSecondHeader && r.request().url().includes('Second')) await new Promise(res => setTimeout(res, opts.slowSecondHeader));
    return r.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify(ok({ cards: [], values: { NAXIS1: width, NAXIS2: height }, categorized: {} })),
    });
  });

  await page.goto('/observations/M42/2024-03-15');
  // The night has a picture, so its FITS files are folded away under it.
  await page.getByRole('button', { name: /^\d+ FITS files?$/ }).click();
  const tile = page.locator('img[src*="fits-thumbnail"]:not([src*="size=preview"])').first();
  await tile.waitFor({ state: 'visible', timeout: 10_000 });
  await tile.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return { dialog, counts };
}

test.describe('FITS viewer opens on the preview', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('shows the preview picture and does not download the frame', async ({ page }) => {
    const { dialog, counts } = await openViewer(page);
    await expect(dialog.locator('img[src*="size=preview"]')).toBeVisible();
    // Give a stray download every chance to start before asserting it did not.
    await page.waitForTimeout(800);
    expect(counts.frame).toBe(0);
    await expect(dialog.locator('canvas')).toHaveCount(0);
  });

  for (const [shape, width, height] of [['portrait', W, H], ['landscape', 3840, 2160]] as const) {
    test(`draws a ${shape} preview in the frame's own shape`, async ({ page }) => {
      const { dialog, counts } = await openViewer(page, { width, height });
      const preview = dialog.locator('img[src*="size=preview"]');
      await expect(preview).toBeVisible();
      await expect.poll(() => counts.headers).toBeGreaterThan(0);
      // The frame is bigger than the pane, so fit shrinks it, and the picture keeps the frame's shape.
      await expect.poll(async () => (await preview.boundingBox())?.height ?? height).toBeLessThan(height);
      const img = (await preview.boundingBox())!;
      expect(img.width / img.height).toBeCloseTo(width / height, 1);
    });
  }

  test('stepping to the next frame never shows a misshapen preview, even while its size is still loading', async ({ page }) => {
    const { dialog } = await openViewer(page, { secondFrame: true, slowSecondHeader: 2000 });
    await expect(dialog.locator('img[src*="size=preview"]')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    const next = dialog.locator('img[src*="Second"][src*="size=preview"]');
    await next.waitFor({ state: 'attached' });
    // Its header is still on the way. The previous frame's size (same sensor) stands in, or nothing is shown.
    await page.waitForTimeout(300);
    const state = await next.evaluate((img) => ({
      hidden: getComputedStyle(img).visibility === 'hidden',
      ratio: img.clientWidth / img.clientHeight,
    }));
    if (!state.hidden) expect(state.ratio).toBeCloseTo(W / H, 1);
  });

  test('zooming in fetches the real frame, then swaps the preview for it', async ({ page }) => {
    const { dialog, counts } = await openViewer(page);
    await expect(dialog.locator('img[src*="size=preview"]')).toBeVisible();
    await dialog.getByRole('button', { name: 'Zoom options' }).click();
    await dialog.getByRole('menuitem', { name: 'Zoom in' }).click();
    await expect(dialog.locator('canvas')).toBeVisible();
    expect(counts.frame).toBe(1);
    await expect(dialog.locator('img[src*="size=preview"]')).toHaveCount(0);
  });

  /** What a trackpad pinch sends: a wheel with Ctrl held. */
  const pinch = (target: Locator, deltaY: number) =>
    target.evaluate((el, dy) => el.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, ctrlKey: true, bubbles: true, cancelable: true })), deltaY);

  test('pinching out stops at Fit, without downloading the frame', async ({ page }) => {
    const { dialog, counts } = await openViewer(page, { width: 2160, height: 3840 });
    const preview = dialog.locator('img[src*="size=preview"]');
    await expect.poll(async () => (await preview.boundingBox())?.height ?? 3840).toBeLessThan(900);
    const fit = (await preview.boundingBox())!;
    await pinch(preview, 500);
    await page.waitForTimeout(500);
    expect((await preview.boundingBox())!.height).toBeCloseTo(fit.height, 0);
    expect(counts.frame).toBe(0);
  });

  test('pinching in and then far out comes back to Fit, not past it', async ({ page }) => {
    const { dialog } = await openViewer(page, { width: 540, height: 960 });
    const preview = dialog.locator('img[src*="size=preview"]');
    await expect.poll(async () => (await preview.boundingBox())?.height ?? 960).toBeLessThan(960);
    const fit = (await preview.boundingBox())!;
    await pinch(preview, -80);
    const canvas = dialog.locator('canvas');
    await expect.poll(async () => (await canvas.boundingBox())?.height ?? 0).toBeGreaterThan(fit.height + 50);
    await pinch(canvas, 900);
    await expect.poll(async () => (await canvas.boundingBox())!.height).toBeCloseTo(fit.height, 0);
  });

  test('moving the stretch fetches the real frame too', async ({ page }) => {
    const { dialog, counts } = await openViewer(page);
    await expect(dialog.locator('img[src*="size=preview"]')).toBeVisible();
    await dialog.getByRole('slider', { name: 'Stretch' }).fill('0.8');
    await expect(dialog.locator('canvas')).toBeVisible();
    expect(counts.frame).toBe(1);
  });

  test('wears the image viewer\'s compact chrome, at the foot of the picture', async ({ page }) => {
    const { dialog } = await openViewer(page);
    // Details sits beside the title, the file's actions (the FITS header among them) are in the menu,
    // and zoom is one readout at the foot of the picture rather than four buttons in a toolbar.
    await expect(dialog.getByRole('button', { name: 'Details' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'FITS Header' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'More actions' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Zoom options' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'View fullscreen' })).toBeVisible();
    await expect(dialog.getByRole('slider', { name: 'Stretch' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Download' })).toHaveCount(0);
  });

  test('the FITS header opens from the top of the menu', async ({ page }) => {
    const { dialog } = await openViewer(page);
    await dialog.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem').first()).toHaveText('FITS Header');
    await page.getByRole('menuitem', { name: 'FITS Header' }).click();
    await expect(page.getByText('FITS Header for Stacked_M42_2024-03-15.fit')).toBeVisible();
  });

  test('Details names the frame without leaving it', async ({ page }) => {
    const { dialog } = await openViewer(page);
    await dialog.getByRole('button', { name: 'Details' }).click();
    const panel = dialog.getByRole('complementary', { name: 'Details' });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Stacked_M42_2024-03-15.fit');
    await expect(panel).toContainText(`${W} × ${H} px`);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  });

  test('fullscreen fills the window with the frame and keeps the viewer open', async ({ page }) => {
    const { dialog } = await openViewer(page);
    await dialog.getByRole('button', { name: 'View fullscreen' }).click();
    await expect(dialog.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Zoom options' })).toBeHidden();
    await expect(dialog.locator('img[src*="size=preview"]')).toBeVisible();
    await dialog.getByRole('button', { name: 'Exit fullscreen' }).click();
    await expect(dialog.getByRole('button', { name: 'Zoom options' })).toBeVisible();
  });
});
