import { test, expect, type Page } from '@playwright/test';
import { MOCK, mockAdminAuth, mockAllRoutes, json, ok } from './fixtures/mocks';

/**
 * The object banner's layout: from `lg` the picture, the text column and the Tonight card are one height, and the buttons never wrap to a
 * second row. Download goes into the ⋯ menu first, then Plan, when the row has no room for them. With a next step on the row, Add
 * observation follows them.
 */
async function openObject(page: Page, width: number, picture?: [number, number]) {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  await page.route('**/api/library/objects/*/media**', r => r.fulfill(json(ok({
    tab: 'sub', groupBy: 'night', counts: { all: 0, sub: 0 }, totals: { all: 0, sub: 0 }, groups: [], items: [], facets: {},
  }))));
  // Registered after the mocks above: the last route added answers first.
  if (picture) await withPicture(page, picture[0], picture[1]);
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/object/${MOCK.catalogEntry.id}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** The banner's grid children: picture, text, and (when there is room for a third column) the Tonight card. */
async function columns(page: Page) {
  return page.evaluate(() => {
    const grid = document.querySelector('h1')?.closest('section')?.querySelector('.grid') as HTMLElement | null;
    return Array.from(grid?.children ?? []).map(c => {
      const r = (c as HTMLElement).getBoundingClientRect();
      return { top: Math.round(r.top), height: Math.round(r.height) };
    });
  });
}

test.describe('Object banner: one height', () => {
  for (const width of [1100, 1280, 1470, 1800, 2200]) {
    test(`the picture and the text column end together at ${width}px`, async ({ page }) => {
      await openObject(page, width);
      const [picture, text] = await columns(page);
      expect(picture.height).toBeGreaterThanOrEqual(360);
      expect(picture.top).toBe(text.top);
      expect(picture.height).toBe(text.height);
    });
  }

  for (const width of [1470, 1800, 2200]) {
    test(`the Tonight card is the same height as them at ${width}px`, async ({ page }) => {
      await openObject(page, width);
      const cols = await columns(page);
      expect(cols).toHaveLength(3);
      expect(new Set(cols.map(c => c.height)).size).toBe(1);
      expect(new Set(cols.map(c => c.top)).size).toBe(1);
    });
  }
});

/** A picture of a given shape for every image the page asks the API for. */
async function withPicture(page: Page, width: number, height: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#1e3a8a"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 4}" fill="#fbbf24"/></svg>`;
  await page.route('**/*', r => {
    if (r.request().resourceType() === 'image' && /\/api\//.test(r.request().url())) return r.fulfill({ contentType: 'image/svg+xml', body: svg });
    return r.fallback();
  });
}

test.describe('Object banner: one height, with a picture', () => {
  const shapes: [string, number, number][] = [['wide', 1600, 900], ['square', 1000, 1000], ['portrait', 1080, 1920]];
  for (const [name, w, h] of shapes) {
    for (const width of [1470, 1800]) {
      test(`a ${name} picture, the text and the Tonight card end together at ${width}px`, async ({ page }) => {
        await openObject(page, width, [w, h]);
        const picture = page.getByRole('img', { name: MOCK.catalogEntry.name, exact: true });
        await expect(picture).toBeVisible();
        const cols = await columns(page);
        expect(cols).toHaveLength(3);
        expect(new Set(cols.map(c => c.height)).size).toBe(1);
        expect(new Set(cols.map(c => c.top)).size).toBe(1);
        // The picture fills its column, so it is as tall as the row too.
        const box = (await picture.boundingBox())!;
        expect(Math.round(box.height)).toBe(cols[0].height);
      });
    }
  }

  test('a portrait picture is cropped to a square, a wide one keeps its shape, and none is stretched', async ({ page }) => {
    await openObject(page, 1800, [1080, 1920]);
    const picture = page.getByRole('img', { name: MOCK.catalogEntry.name, exact: true });
    await expect(picture).toBeVisible();
    const pBox = (await picture.boundingBox())!;
    // Square, not the file's 9:16, and covering its box rather than squeezed into it.
    expect(Math.abs(pBox.width / pBox.height - 1)).toBeLessThan(0.02);
    expect(await picture.evaluate(el => getComputedStyle(el).objectFit)).toBe('cover');

    // A later route answers first, so this replaces the portrait for the reload.
    await withPicture(page, 1600, 900);
    await page.reload();
    const wide = page.getByRole('img', { name: MOCK.catalogEntry.name, exact: true });
    await expect(wide).toBeVisible();
    const wBox = (await wide.boundingBox())!;
    // Wider than square: it keeps its own shape (cropped only if the column's width cap stops it).
    expect(wBox.width / wBox.height).toBeGreaterThan(1.2);
    expect(wBox.width / wBox.height).toBeLessThanOrEqual(1600 / 900 + 0.02);
  });
});

test.describe('Object banner: stacked below lg', () => {
  for (const [width, height] of [[390, 240], [800, 300]] as const) {
    test(`the picture keeps its stepped height at ${width}px, and the page does not scroll sideways`, async ({ page }) => {
      await openObject(page, width, [1600, 900]);
      await expect(page.getByRole('img', { name: MOCK.catalogEntry.name, exact: true })).toBeVisible();
      const [picture] = await columns(page);
      expect(picture.height).toBe(height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
});

test.describe('Object banner: buttons that would wrap go into the menu', () => {
  /** Where the buttons sit vertically (centers: the main button is taller than the quiet ones), so one value means one row. */
  async function rowCenters(page: Page) {
    const centers: number[] = [];
    for (const name of ['Add observation', 'Plan', 'Download', 'More actions']) {
      const button = page.getByRole('button', { name, exact: true }).first();
      if (await button.isVisible().catch(() => false)) {
        const box = (await button.boundingBox())!;
        centers.push(Math.round(box.y + box.height / 2));
      }
    }
    return centers;
  }

  /** The widest window, scanning down, where Download has left the row. The row's room depends on the picture and the language, so
   *  the width is found rather than fixed. */
  async function widthWhereDownloadMoves(page: Page): Promise<number> {
    for (const width of [1470, 1400, 1300, 1200, 1100, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      if (!(await page.getByRole('button', { name: 'Download', exact: true }).isVisible())) return width;
    }
    throw new Error('Download never left the row down to 1024px; the test needs a narrower window');
  }

  for (const width of [1024, 1100, 1280, 1470, 1600, 1800, 2200]) {
    test(`the buttons stay on one row at ${width}px`, async ({ page }) => {
      await openObject(page, width);
      const centers = await rowCenters(page);
      expect(centers.length).toBeGreaterThanOrEqual(2);
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(2);
    });
  }

  test('with room, Plan and Download are on the row and not in the menu', async ({ page }) => {
    await openObject(page, 2200);
    for (const name of ['Plan', 'Download']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'More actions' }).click();
    for (const name of ['Plan', 'Download']) await expect(page.getByRole('menuitem', { name, exact: true })).toHaveCount(0);
  });

  test('without room, Download goes into the menu first, is not on the row too, and still works', async ({ page }) => {
    await openObject(page, 1470);
    await widthWhereDownloadMoves(page);
    await page.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Download', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0);
    // Plan stays on the row for as long as Download alone makes room.
    if (await page.getByRole('button', { name: 'Plan', exact: true }).isVisible()) {
      await expect(page.getByRole('menuitem', { name: 'Plan', exact: true })).toHaveCount(0);
    }
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('Plan is the second to go, and only after Download', async ({ page }) => {
    await openObject(page, 1470);
    for (const width of [1024, 900, 820, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      const planOnRow = await page.getByRole('button', { name: 'Plan', exact: true }).isVisible();
      const downloadOnRow = await page.getByRole('button', { name: 'Download', exact: true }).isVisible();
      expect(!planOnRow && downloadOnRow, 'Plan never leaves while Download stays').toBe(false);
    }
  });

  test('it follows the window: widening gives the buttons their places back', async ({ page }) => {
    await openObject(page, 1470);
    const narrow = await widthWhereDownloadMoves(page);
    await page.setViewportSize({ width: 2200, height: 900 });
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
    await page.setViewportSize({ width: narrow, height: 900 });
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0);
  });
});
