import { test, expect, type Page, type Locator } from '@playwright/test';
import sharp from 'sharp';
import { mockAllRoutes, MOCK, ok } from './fixtures/mocks';

/**
 * The annotation status tile must never cover the picture or move it, and an estimate must recede when zoomed in.
 *
 * Both are about rendered geometry, so these measure real boxes in a real browser: the tile ("dock") against the part of
 * the picture that is actually visible (the picture's own box clipped by its pane, since a zoomed picture is larger
 * than the pane and the pane's edge is what hides the rest).
 */

const FILE = {
  name: 'Stacked_295_NGC 1432_10.0s_IRCUT_20250811-052608.jpg',
  size: 5_242_880, type: 'image' as const, fileType: 'stacked' as const, path: 'NGC1432/Stacked_295.jpg',
  exposure: '10.0s', filter: 'IRCUT', timestamp: '2025-08-11T05:26:08', date: '2024-03-15', frameCount: 295,
  isThumbnail: false, previewable: true,
  downloadUrl: '/api/library/file?path=NGC1432/Stacked_295.jpg',
  thumbUrl: '/api/library/file/thumbnail?path=NGC1432/Stacked_295.jpg',
};

const ANNOTATION = (quality: 'approximate' | 'solved') => ok({
  quality, reason: null, imageWidth: 1000, imageHeight: 1500, pixelScaleArcsec: 2.4,
  annotations: [
    { id: 'NGC1432', label: 'Maia Nebula', designation: 'NGC1432', typeCode: 'RfN', type: 'Reflection Nebula', magnitude: 4, x: 500, y: 700, r: 120, rTrue: 120, oversized: false, isTarget: true },
    { id: 'IC349', label: 'IC349', designation: null, typeCode: 'RfN', type: 'Reflection Nebula', magnitude: 9, x: 560, y: 760, r: 30, rTrue: 30, oversized: false, isTarget: false },
  ],
  solver: { supported: true, binaryInstalled: false, dbInstalled: false, ready: false, state: 'idle', step: null, progress: 0, error: null },
  solve: { state: 'idle', message: null },
});

async function open(page: Page, w: number, h: number, quality: 'approximate' | 'solved' = 'approximate', opts: { annotate?: boolean; annotation?: unknown } = {}) {
  await mockAllRoutes(page);
  await page.route('**/api/observations/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({
    ...MOCK.observationDetail, files: [FILE], stackedCount: 1, fitsCount: 0, subFrameCount: 0, processedCount: 0,
  })) }));
  await page.route('**/api/library/observations/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({
    ...MOCK.observationDetail, files: [FILE], stackedCount: 1, fitsCount: 0, subFrameCount: 0, processedCount: 0,
  })) }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#123"/></svg>`;
  await page.route('**/api/library/file**', r => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg }));
  await page.route('**/api/annotate?**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(opts.annotation ?? ANNOTATION(quality)) }));
  await page.route('**/api/catalog/**/info', r => r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ ok: false, data: null, error: { code: 'NOT_FOUND', message: 'x' } }) }));

  await page.goto('/observations/M42/2024-03-15');
  const tile = page.locator('img[src*="NGC1432"]:not([aria-hidden="true"])').first();
  await tile.waitFor({ state: 'visible', timeout: 10_000 });
  await tile.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const img = dialog.locator('img[alt]:not([aria-hidden="true"])').first();
  await expect.poll(async () => (await img.boundingBox())?.width ?? 0, { timeout: 5000 }).toBeGreaterThan(0);
  if (opts.annotate === false) return { dialog, img };
  await dialog.getByRole('button', { name: 'Name the objects in this image' }).click();
  // The rings are what turning it on shows; the tile may or may not have room beside the picture.
  await expect(dialog.getByRole('button', { name: /^Details for/ }).first()).toBeVisible();
  return { dialog, img };
}

/** Zoom lives in the readout at the foot of the picture, and Download in the header's menu. */
async function zoomTo(dialog: Locator, item: 'Fit' | '100%' | 'Zoom in') {
  await dialog.getByRole('button', { name: 'Zoom options' }).click();
  await dialog.page().getByRole('menuitem', { name: item }).click();
}
async function chooseDownload(dialog: Locator) {
  await dialog.getByRole('button', { name: 'More actions' }).click();
  await dialog.page().getByRole('menuitem', { name: 'Download' }).click();
}

type Box = { x: number; y: number; width: number; height: number };

/**
 * Wait until the viewer is at rest: the picture has loaded (its aspect ratio sets the panel width, which then
 * transitions) and no CSS transition or animation is still running. Polling the box alone is not enough: on a slow
 * runner two reads 60ms apart can match while the panel has not started its resize yet.
 */
async function atRest(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => {
    const img = document.querySelector<HTMLImageElement>('[role="dialog"] img[alt]:not([aria-hidden="true"])');
    return !!img && img.complete && img.naturalWidth > 0;
  })).toBe(true);
  // Two frames, so a transition that the load just triggered has been registered before we ask about it.
  await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map(a => a.finished)));
}

/** The viewer animates open; measure only once its pane has stopped moving. */
async function settled(locator: Locator): Promise<Box> {
  await atRest(locator.page());
  let last = JSON.stringify(await locator.boundingBox());
  for (let i = 0; i < 40; i++) {
    await locator.page().waitForTimeout(60);
    const now = JSON.stringify(await locator.boundingBox());
    if (now === last) return JSON.parse(now) as Box;
    last = now;
  }
  throw new Error('the viewer never settled');
}
function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}
function intersect(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) };
}

/** The tile, if it is showing, must not overlap any part of the picture that can be seen. */
async function tileOverlapsPicture(dialog: Locator, img: Locator): Promise<{ shown: boolean; overlap: number }> {
  const dockLocator = dialog.locator('[data-annotation-dock]');
  if ((await dockLocator.count()) === 0) return { shown: false, overlap: 0 };
  const dock = (await dockLocator.boundingBox())!;
  const pane = (await dialog.locator('[data-lightbox-pane]').boundingBox())!;
  const visible = intersect((await img.boundingBox())!, pane);
  return { shown: true, overlap: overlapArea(dock, visible) };
}

test.describe('Annotation tile placement', () => {
  test.use({ viewport: { width: 1280, height: 760 } });

  test('rings are clipped to the picture, never drawn over the panel beside it', async ({ page }) => {
    const { dialog, img } = await open(page, 600, 1800);
    const overlay = dialog.locator('svg[data-annotation-overlay]');
    // The overlay is exactly the picture's box, and paints nothing outside it.
    const box = await settled(overlay);
    const pic = await settled(img);
    for (const k of ['x', 'y', 'width', 'height'] as const) expect(box[k], `overlay ${k}`).toBeCloseTo(pic[k], 0);
    expect(await overlay.evaluate(el => getComputedStyle(el).overflow)).toBe('hidden');
  });

  test('turning annotate on does not move or resize the picture', async ({ page }) => {
    const { dialog, img } = await open(page, 600, 1800, 'approximate', { annotate: false });
    const paneBefore = await settled(dialog.locator('[data-lightbox-pane]'));
    const imgBefore = await settled(img);
    await dialog.getByRole('button', { name: 'Name the objects in this image' }).click();
    await expect(dialog.locator('[data-annotation-dock]')).toBeVisible();
    await page.waitForTimeout(300);
    const paneAfter = await settled(dialog.locator('[data-lightbox-pane]'));
    const imgAfter = await settled(img);
    for (const k of ['x', 'y', 'width', 'height'] as const) {
      expect(paneAfter[k], `pane ${k}`).toBeCloseTo(paneBefore[k], 0);
      expect(imgAfter[k], `picture ${k}`).toBeCloseTo(imgBefore[k], 0);
    }
    // And it is still centered in its pane.
    expect(imgAfter.x + imgAfter.width / 2).toBeCloseTo(paneAfter.x + paneAfter.width / 2, 0);
  });

  test('a portrait picture and the tile never overlap, at fit or while zooming in', async ({ page }) => {
    const { dialog, img } = await open(page, 600, 1800);
    const fit = await tileOverlapsPicture(dialog, img);
    expect(fit.shown, 'a portrait picture leaves room for the tile at fit').toBe(true);
    expect(fit.overlap).toBe(0);
    for (let i = 0; i < 4; i++) {
      await zoomTo(dialog, 'Zoom in');
      await page.waitForTimeout(120);
      const r = await tileOverlapsPicture(dialog, img);
      expect(r.overlap, `zoom step ${i + 1}`).toBe(0);
    }
    await zoomTo(dialog, '100%');
    await page.waitForTimeout(150);
    expect((await tileOverlapsPicture(dialog, img)).overlap, 'at 1:1').toBe(0);
  });

  test('with no room the tile steps aside and the button keeps the status', async ({ page }) => {
    const { dialog, img } = await open(page, 2400, 1000);
    // A wide picture fills the pane at fit: nothing beside it.
    expect((await tileOverlapsPicture(dialog, img)).shown).toBe(false);
    await expect(dialog.locator('[data-annotation-dot]')).toBeVisible();
    // The names are still one click away, and open over the picture only when asked.
    await dialog.getByRole('button', { name: 'Show object names' }).click();
    await expect(dialog.locator('[data-annotation-peek]')).toBeVisible();
    await expect(dialog.getByText('Object names')).toBeVisible();
    await dialog.getByRole('button', { name: /^Details for Maia Nebula/ }).last().click();
    await expect(page.locator('[role="dialog"][aria-label="Maia Nebula"]')).toBeVisible();
  });

  test('zoomed in the tile is gone and the dot stays; back at fit the tile returns', async ({ page }) => {
    const { dialog, img } = await open(page, 600, 1800);
    await zoomTo(dialog, '100%');
    await expect.poll(async () => (await tileOverlapsPicture(dialog, img)).shown).toBe(false);
    await expect(dialog.locator('[data-annotation-dot]')).toBeVisible();
    await zoomTo(dialog, 'Fit');
    await expect.poll(async () => (await tileOverlapsPicture(dialog, img)).shown).toBe(true);
    expect((await tileOverlapsPicture(dialog, img)).overlap).toBe(0);
  });

  test('the tile narrows to fit a thin strip instead of overlapping', async ({ page }) => {
    // A picture a little narrower than the pane leaves a strip too thin for the full tile.
    const { dialog, img } = await open(page, 1000, 560);
    const r = await tileOverlapsPicture(dialog, img);
    expect(r.overlap).toBe(0);
    if (r.shown) {
      const dock = (await dialog.locator('[data-annotation-dock]').boundingBox())!;
      const picture = (await img.boundingBox())!;
      expect(dock.x + dock.width, 'the tile ends before the picture starts').toBeLessThanOrEqual(picture.x);
    }
  });
});

test.describe('Annotation tile on a narrow screen', () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test('the tile becomes a bar above the picture, not over it', async ({ page }) => {
    const { dialog, img } = await open(page, 1200, 1800);
    expect((await tileOverlapsPicture(dialog, img)).overlap, 'narrow at fit').toBe(0);
    const dock = (await dialog.locator('[data-annotation-dock]').boundingBox())!;
    const pane = (await dialog.locator('[data-lightbox-pane]').boundingBox())!;
    expect(pane.y, 'the pane starts below the bar').toBeGreaterThanOrEqual(dock.y + dock.height);
    await zoomTo(dialog, '100%');
    // The bar grows a hint line once zoomed, and the pane follows it a frame later: judge the settled layout.
    await expect.poll(async () => (await tileOverlapsPicture(dialog, img)).overlap, { message: 'narrow at 1:1' }).toBe(0);
  });
});

test.describe('Estimated rings recede when zoomed in', () => {
  test.use({ viewport: { width: 1280, height: 760 } });

  const ringOpacity = (dialog: Locator) =>
    dialog.locator('svg circle[fill="none"]:not([stroke="black"])').first().evaluate(el => Number(el.getAttribute('stroke-opacity') ?? '1'));

  test('an estimate fades past twice fit, with a hint, and returns at fit', async ({ page }) => {
    const { dialog } = await open(page, 1200, 1800, 'approximate');
    expect(await ringOpacity(dialog)).toBe(1);
    await expect(dialog.getByRole('status')).toHaveCount(0);
    await zoomTo(dialog, '100%');
    await expect.poll(() => ringOpacity(dialog)).toBeLessThan(0.5);
    await expect(dialog.getByRole('status')).toContainText('Rings are estimates');
    await zoomTo(dialog, 'Fit');
    await expect.poll(() => ringOpacity(dialog)).toBe(1);
  });

  test('a real solution never fades', async ({ page }) => {
    const { dialog } = await open(page, 1200, 1800, 'solved');
    await zoomTo(dialog, '100%');
    await page.waitForTimeout(300);
    expect(await ringOpacity(dialog)).toBe(1);
    await expect(dialog.getByRole('status')).toHaveCount(0);
  });
});


test.describe('Saving an annotated picture', () => {
  test.use({ viewport: { width: 1280, height: 760 } });

  /** A real JPEG, because the burn decodes the file in the browser and an SVG stand-in cannot be decoded that way. */
  async function openWithJpeg(page: Page, annotate: boolean) {
    const jpeg = await sharp({ create: { width: 1000, height: 1500, channels: 3, background: '#112244' } }).jpeg().toBuffer();
    await mockAllRoutes(page);
    const obs = ok({ ...MOCK.observationDetail, files: [FILE], stackedCount: 1, fitsCount: 0, subFrameCount: 0, processedCount: 0 });
    await page.route('**/api/observations/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(obs) }));
    await page.route('**/api/library/observations/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(obs) }));
    await page.route('**/api/library/file**', r => r.fulfill({ status: 200, contentType: 'image/jpeg', body: jpeg }));
    await page.route('**/api/annotate?**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ANNOTATION('solved')) }));
    await page.route('**/api/catalog/**/info', r => r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ ok: false, data: null, error: { code: 'NOT_FOUND', message: 'x' } }) }));
    await page.goto('/observations/M42/2024-03-15');
    const tile = page.locator('img[src*="NGC1432"]:not([aria-hidden="true"])').first();
    await tile.waitFor({ state: 'visible', timeout: 10_000 });
    await tile.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    if (annotate) {
      await dialog.getByRole('button', { name: 'Name the objects in this image' }).click();
      await expect(dialog.getByRole('button', { name: /^Details for/ }).first()).toBeVisible();
    }
    return dialog;
  }

  test('with the names showing, Download offers to burn them in and the copy has the rings in place', async ({ page }, info) => {
    const dialog = await openWithJpeg(page, true);
    await chooseDownload(dialog);
    const choice = page.getByRole('dialog', { name: 'Save this picture' });
    await expect(choice).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      choice.getByRole('button', { name: /With names drawn in/ }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/-annotated\.jpg$/);
    const file = info.outputPath('annotated.jpg');
    await download.saveAs(file);

    const { data, info: meta } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
    expect([meta.width, meta.height]).toEqual([1000, 1500]);
    const px = (x: number, y: number) => Array.from(data.subarray((y * meta.width + x) * meta.channels, (y * meta.width + x) * meta.channels + 3));
    // Background well away from any ring is untouched; the target's ring (amber) passes through (620, 700).
    expect(px(50, 50)[2]).toBeGreaterThan(50);
    expect(px(50, 50)[0]).toBeLessThan(40);
    const ring = px(620, 700);
    await sharp(file).extract({ left: 300, top: 520, width: 400, height: 360 }).toFile(info.outputPath('crop.png'));
    expect(ring[0], 'amber ring, red channel').toBeGreaterThan(180);
    expect(ring[0] - ring[2], 'amber, not the blue background').toBeGreaterThan(60);
  });

  test('"Original file" downloads the untouched file', async ({ page }) => {
    const dialog = await openWithJpeg(page, true);
    await chooseDownload(dialog);
    const choice = page.getByRole('dialog', { name: 'Save this picture' });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      choice.getByRole('button', { name: /Original file/ }).click(),
    ]);
    expect(download.suggestedFilename()).not.toMatch(/annotated/);
  });

  test('with the names hidden, Download just downloads', async ({ page }) => {
    const dialog = await openWithJpeg(page, false);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      chooseDownload(dialog),
    ]);
    expect(download.suggestedFilename()).toBe(FILE.name);
    await expect(page.getByRole('dialog', { name: 'Save this picture' })).toHaveCount(0);
  });
});

test.describe('Annotation details card', () => {
  test.use({ viewport: { width: 3008, height: 1692 } });

  test('opens beside its ring and stays inside the picture pane', async ({ page }) => {
    const { dialog } = await open(page, 4000, 2250);
    await page.route('**/api/catalog/**/info', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({
      name: 'Maia Nebula', type: 'Reflection Nebula', constellation: 'Taurus', magnitude: 4, description: 'A reflection nebula. '.repeat(40),
      ra: 1, dec: 2, distance: '440 ly', distanceLy: 440, size: '30 arcmin', imageUrl: '', wikiUrl: null,
      alsoKnownAs: ['Maia', 'IC 349', 'Sh2-1', 'M 45'], override: null,
    })) }));
    await dialog.getByRole('button', { name: /^Details for Maia Nebula/ }).first().click();
    const card = page.locator('[role="dialog"][aria-label="Maia Nebula"]');
    await expect(card).toBeVisible();
    const pane = (await dialog.locator('[data-lightbox-pane]').boundingBox())!;
    const box = (await card.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(pane.x - 1);
    expect(box.y).toBeGreaterThanOrEqual(pane.y - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(pane.y + pane.height + 1);
  });
});

test.describe("What's in my image: notable objects and asteroids", () => {
  test.use({ viewport: { width: 1280, height: 760 } });

  const WITH_NOTABLE = () => {
    const base = ANNOTATION('solved');
    return ok({
      ...base.data,
      annotations: [
        ...base.data.annotations,
        { id: 'notable:3c273', label: '3C 273', designation: null, typeCode: 'quasar', type: 'quasar', magnitude: null, x: 300, y: 400, r: 18, rTrue: 18, oversized: false, isTarget: false, layer: 'notable' },
      ],
    });
  };
  const SOLAR = ok({
    status: 'ok', epoch: '2025-08-11T03:26:08.000Z', epochSource: 'file', fainter: 41, message: null,
    annotations: [{
      id: 'sso:17684', label: '(17684) 1997 AS16', designation: null, typeCode: 'MB>Outer', type: 'MB>Outer', magnitude: 17.8,
      x: 400, y: 1100, r: 18, rTrue: 18, oversized: false, isTarget: false, layer: 'solarSystem',
      sso: { number: 17684, bodyClass: 'MB>Outer', vmag: 17.8, motionArcsecPerHour: 24.8, distanceAu: 2.04, link: 'https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/?sstr=17684' },
    }],
  });

  test('a notable object has its own card and layer switch; asteroids are asked only once the layer is on', async ({ page }) => {
    let solarAsks = 0;
    const { dialog } = await open(page, 600, 1800, 'solved', { annotation: WITH_NOTABLE() });
    // After open(): its catch-all mocks are registered last and would win otherwise.
    await page.route('**/api/annotate/solar-system?**', r => {
      solarAsks++;
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SOLAR) });
    });
    const dock = dialog.locator('[data-annotation-dock]');
    await expect(dock).toBeVisible();

    await dialog.getByRole('button', { name: 'Details for 3C 273' }).first().click();
    const card = page.locator('[role="dialog"][aria-label="3C 273"]');
    await expect(card).toContainText('Quasar');
    await expect(card).toContainText('first quasar ever identified');
    await expect(card.getByRole('link', { name: /SIMBAD/ })).toHaveAttribute('href', /Ident=3C%20273/);
    await card.getByRole('button', { name: 'Close details' }).click();

    await dock.getByRole('checkbox', { name: 'Notable objects' }).uncheck();
    await expect(dialog.getByRole('button', { name: 'Details for 3C 273' })).toHaveCount(0);
    await dock.getByRole('checkbox', { name: 'Notable objects' }).check();

    expect(solarAsks).toBe(0);
    await dock.getByRole('checkbox', { name: 'Asteroids and comets' }).check();
    await expect(dock).toContainText('1 asteroid or comet. 41 fainter ones not shown.');
    expect(solarAsks).toBe(1);
    await dialog.getByRole('button', { name: 'Details for (17684) 1997 AS16' }).first().click();
    const sso = page.locator('[role="dialog"][aria-label="(17684) 1997 AS16"]');
    await expect(sso).toContainText('Main-belt asteroid');
    await expect(sso).toContainText('Magnitude 17.8');
    await expect(sso.getByRole('link', { name: /JPL/ })).toHaveAttribute('href', /sstr=17684/);
  });

  // A zoomed-in ring is much bigger than the button on it: placing the card by the button alone covered the ring.
  for (const [where, y] of [['high', 500], ['low', 1300]] as const) {
    test(`the card of a large ring ${where} in the picture does not cover the ring`, async ({ page }) => {
      const base = ANNOTATION('solved');
      const { dialog } = await open(page, 600, 1800, 'solved', {
        annotation: ok({
          ...base.data,
          annotations: [{ id: 'notable:ton618', label: 'TON 618', designation: null, typeCode: 'quasar', type: 'quasar', magnitude: null, x: 300, y, r: 200, rTrue: 200, oversized: false, isTarget: false, layer: 'notable' }],
        }),
      });
      await dialog.locator('[data-annotation-info="notable:ton618"]').click();
      const card = page.locator('[role="dialog"][aria-label="TON 618"]');
      await expect(card).toContainText('Quasar');
      const ring = (await dialog.locator('[data-annotation-ring="notable:ton618"]').boundingBox())!;
      const box = (await card.boundingBox())!;
      const overlaps = box.x < ring.x + ring.width && box.x + box.width > ring.x
        && box.y < ring.y + ring.height && box.y + box.height > ring.y;
      expect(overlaps, `card ${JSON.stringify(box)} over ring ${JSON.stringify(ring)}`).toBe(false);
    });
  }

  test('a failed asteroid lookup says so, counts down to the next try, and can be asked again now', async ({ page }) => {
    let asks = 0;
    await open(page, 600, 1800, 'solved').then(async ({ dialog }) => {
      await page.route('**/api/annotate/solar-system?**', r => {
        asks += 1;
        const failed = { status: 'unavailable', epoch: null, epochSource: null, annotations: [], fainter: 0, message: 'x', failure: 'failing' };
        return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(asks === 1 ? failed : { ...failed, status: 'ok', message: null, failure: null })) });
      });
      const dock = dialog.locator('[data-annotation-dock]');
      await dock.getByRole('checkbox', { name: 'Asteroids and comets' }).check();
      await expect(dock).toContainText('is not answering properly');
      await expect(dock).toContainText(/Trying again in \d+ s\./);
      await dock.getByRole('button', { name: 'Try now' }).click();
      await expect(dock).toContainText('No asteroid or comet brighter than magnitude 20.');
      expect(asks).toBe(2);
    });
  });

  test('names stay level and on their rings when the picture is turned', async ({ page }) => {
    const { dialog } = await open(page, 600, 1800, 'solved');
    const attached = async () => {
      const ring = await settled(dialog.locator('[data-annotation-ring="IC349"]'));
      const label = (await dialog.locator('[data-annotation-info="IC349"]').boundingBox())!;
      const dx = Math.max(label.x - (ring.x + ring.width), ring.x - (label.x + label.width), 0);
      const dy = Math.max(label.y - (ring.y + ring.height), ring.y - (label.y + label.height), 0);
      return { gap: Math.hypot(dx, dy), level: label.width > label.height };
    };
    const before = await attached();
    expect(before.level).toBe(true);
    await page.keyboard.press('r');
    const after = await attached();
    expect(after.level).toBe(true);
    for (const at of [before, after]) expect(at.gap).toBeLessThan(100);
  });

  test('explains why asteroids cannot be shown when the setting is off', async ({ page }) => {
    const { dialog } = await open(page, 600, 1800, 'solved');
    await page.route('**/api/annotate/solar-system?**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({
      status: 'disabled', epoch: null, epochSource: null, annotations: [], fainter: 0, message: null,
    })) }));
    const dock = dialog.locator('[data-annotation-dock]');
    await expect(dock).toBeVisible();
    await dock.getByRole('checkbox', { name: 'Asteroids and comets' }).check();
    await expect(dock).toContainText('Turn on “Label asteroids and comets in pictures” in Settings');
  });
});
