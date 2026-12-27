import { test, expect, type Page } from '@playwright/test';
import { MOCK, mockAdminAuth, mockAllRoutes, json, ok } from './fixtures/mocks';

/** The All tab's grid: single mosaic panels are folded, and a long wall of pictures opens in parts. */
function picture(n: number, name: string) {
  const path = `M31/2026-11-02/${name}`;
  return {
    id: `telescope:${n}`, kind: 'telescope', objectId: MOCK.catalogEntry.id, recordId: null, name, date: '2026-11-02', telescope: null,
    exposure: null, filter: null, frameCount: null, format: 'JPEG', size: 1000, capturedAt: '2026-11-03T10:00:00Z', isFavorite: false,
    previewable: true, path, thumbUrl: '/api/library/thumb/x', previewUrl: '/api/library/thumb/x', downloadUrl: `/api/library/files/${n}`,
    isImage: true, isFits: false, hasHistory: false, groupKey: 'all', file: { name, path, size: 1000, date: '2026-11-02' },
  };
}

async function open(page: Page, width: number, stacks: number, panels: number) {
  const items = [
    ...Array.from({ length: panels }, (_, i) => picture(1000 + i, `Stacked_15_M31 r1c${i + 1}_30.0s_LP_20261102-0${i}0000.jpg`)),
    ...Array.from({ length: stacks }, (_, i) => picture(i, `Stacked_${i + 10}_M31_30.0s_LP_20261102-000000.jpg`)),
  ];
  const n = items.length;
  await mockAllRoutes(page);
  await mockAdminAuth(page);
  await page.route('**/api/library/objects/*/media**', r => r.fulfill(json(ok({
    counts: { all: n, sub: 0, stack: 0, processed: 0, video: 0, project: 0 }, nightCount: 1,
    facets: { telescopes: [], filters: [], nights: [], formats: [], panels: [] },
    groups: [{ key: 'all', label: 'all', date: null, telescope: null, count: n, subCount: 0, frames: 0, exposure: null, integrationSec: null, integrationSource: null, pinned: false, panels: [] }],
    items, total: n, nextOffset: null,
  }))));
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/object/${MOCK.catalogEntry.id}?view=media&tab=all`);
}
const tiles = (page: Page) => page.getByRole('button', { name: /Nov 2, 2026$/ });

test('mosaic panels are folded below the pictures and open on request', async ({ page }) => {
  await open(page, 1280, 3, 4);
  await expect(tiles(page)).toHaveCount(3);
  const fold = page.getByRole('button', { name: /Mosaic panels · 4/ });
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await fold.click();
  await expect(tiles(page)).toHaveCount(7);
});

test('an object with nothing but panels shows them', async ({ page }) => {
  await open(page, 1280, 0, 4);
  await expect(tiles(page)).toHaveCount(4);
  await expect(page.getByRole('button', { name: /Mosaic panels/ })).toHaveCount(0);
});

test('a phone shows two pictures to a row and the first twelve', async ({ page }) => {
  await open(page, 390, 30, 0);
  await expect(tiles(page)).toHaveCount(12);
  const [a, b] = [await tiles(page).nth(0).boundingBox(), await tiles(page).nth(1).boundingBox()];
  expect(a!.y).toBe(b!.y);
  await page.getByRole('button', { name: 'Show 18 more' }).click();
  await expect(tiles(page)).toHaveCount(30);
  await expect(page.getByRole('button', { name: /^Show \d+ more$/ })).toHaveCount(0);
});

test('a phone fits the tabs and keeps an empty Processing files in the ⋯ menu', async ({ page }) => {
  await open(page, 390, 3, 0);
  const row = page.getByRole('tablist', { name: 'Media type' });
  await expect(row.getByRole('tab', { name: /^All/ })).toBeVisible();
  await expect(row.getByRole('tab', { name: /^Processing files/ })).toHaveCount(0);
  expect(await row.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Processing files' }).click();
  await expect(row.getByRole('tab', { name: /^Processing files/ })).toHaveAttribute('aria-selected', 'true');
  await expect(row.getByRole('tab', { name: /^Processing files/ })).toBeInViewport({ ratio: 0.9 });
});

test('a wider window keeps Processing files in the row', async ({ page }) => {
  await open(page, 1280, 3, 0);
  await expect(page.getByRole('tab', { name: /^Processing files/ })).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Processing files' })).toHaveCount(0);
});
