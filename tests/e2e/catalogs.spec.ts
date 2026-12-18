import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, json, ok } from './fixtures/mocks';
import { CATALOG_LIST } from '../../src/lib/catalogMeta';

const TOTAL = 1048;
const IMAGED = 78;
const PER = Math.ceil(TOTAL / CATALOG_LIST.length);

/** One catalog's progress, split so the hub's dedupe sees TOTAL unique objects. */
function progressFor(catalog: string, index: number) {
  const start = index * PER;
  const count = Math.min(PER, TOTAL - start);
  const objects = Array.from({ length: count }, (_, i) => {
    const n = start + i;
    return {
      number: n + 1, id: `OBJ${n}`, ngcName: `NGC${n}`, name: `Object ${n}`, type: 'Galaxy',
      typeClass: 'galaxy', constellation: 'Orion', magnitude: 8, majorAxisArcmin: 10,
      ra: 1, dec: 1, isImaged: n < IMAGED, libraryObjectId: null, sessionCount: 0, imagedVia: null,
    };
  });
  return {
    catalog, label: catalog, total: count,
    imagedCount: objects.filter(o => o.isImaged).length,
    imagedInFrameCount: 0,
    byType: {
      galaxy: { imaged: 0, total: 0 }, nebula: { imaged: 0, total: 0 },
      cluster: { imaged: 0, total: 0 }, other: { imaged: 0, total: 0 },
    },
    objects,
  };
}

async function mockCatalogs(page: Page) {
  await mockAllRoutes(page);
  await page.route('**/api/catalogs/*/progress', r => {
    const id = new URL(r.request().url()).pathname.split('/').at(-2) ?? '';
    const index = Math.max(0, CATALOG_LIST.findIndex(c => c.id === id));
    return r.fulfill(json(ok(progressFor(id, index))));
  });
}

test.describe('Catalogs hub', () => {
  test('the header carries the totals, every catalog shows, and List switches to rows', async ({ page }) => {
    await mockCatalogs(page);
    await page.goto('/catalogs');

    await expect(page.getByRole('heading', { name: 'Explore', level: 1 })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Catalogs' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText(/78 Imaged/)).toBeVisible();
    await expect(page.getByText(/1,048 Catalog objects/)).toBeVisible();
    await expect(page.getByText(/Messier 71% Closest to done/)).toBeVisible();

    // Every program is always shown, counted from the list so a new catalog does not break this test.
    const boards = page.getByRole('link', { name: / catalog, \d[\d,]* of \d[\d,]* objects imaged$/ });
    await expect(boards).toHaveCount(CATALOG_LIST.length);

    const view = page.getByRole('group', { name: 'View' });
    await expect(view.getByRole('button', { name: 'Grid' })).toHaveAttribute('aria-pressed', 'true');
    await view.getByRole('button', { name: 'List' }).click();
    await expect(view.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');

    // Rows carry the same links, plus the per-catalog figures.
    await expect(boards).toHaveCount(CATALOG_LIST.length);
    await expect(page.getByText('To go').first()).toBeVisible();
  });

  test('is a tab of Explore, ahead of the sky map, and no longer a nav item', async ({ page }) => {
    await mockCatalogs(page);
    await page.goto('/explore');

    await expect(page.getByRole('tab')).toHaveText([/^Discover/, /^Wishlist/, /^Catalogs/]);
    const catalogs = page.getByRole('tab', { name: 'Catalogs' });
    const skyMap = page.getByRole('main').getByRole('link', { name: 'Sky map' });
    expect((await catalogs.boundingBox())!.x).toBeLessThan((await skyMap.boundingBox())!.x);
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Catalogs' })).toHaveCount(0);

    await catalogs.click();
    await expect(page).toHaveURL(/\/catalogs$/);
    await expect(page.getByText(/78 Imaged/)).toBeVisible();

    await page.getByRole('tab', { name: 'Wishlist' }).click();
    await expect(page).toHaveURL(/\/explore\?tab=wishlist$/);
    await page.getByRole('tab', { name: 'Discover' }).click();
    await expect(page).toHaveURL(/\/explore$/);
  });
});

test.describe('Catalog board', () => {
  const objects = [
    {
      number: 1, id: 'BERK1', ngcName: null, name: 'Berkeley 1', type: 'Open Cluster',
      typeClass: 'cluster', constellation: 'Cygnus', magnitude: 9, majorAxisArcmin: 10,
      ra: 20, dec: 40, isImaged: true, libraryObjectId: null, sessionCount: 0, imagedVia: null,
    },
    {
      number: 2, id: 'BERK2', ngcName: null, name: 'Berkeley 2', type: 'Open Cluster',
      typeClass: 'cluster', constellation: 'Cygnus', magnitude: 10, majorAxisArcmin: 8,
      ra: 20, dec: 41, isImaged: false, libraryObjectId: null, sessionCount: 0, imagedVia: null,
    },
    {
      number: 3, id: 'BERK3', ngcName: null, name: 'Berkeley 3', type: 'Nebula',
      typeClass: 'nebula', constellation: 'Cygnus', magnitude: 11, majorAxisArcmin: 6,
      ra: 20, dec: 42, isImaged: false, libraryObjectId: null, sessionCount: 0, imagedVia: null,
    },
  ];

  async function mockBoard(page: Page) {
    await mockAllRoutes(page);
    await page.route('**/api/catalogs/berkeley/progress', r => r.fulfill(json(ok({
      catalog: 'berkeley',
      label: 'Berkeley Open Clusters',
      total: objects.length,
      imagedCount: 1,
      imagedInFrameCount: 0,
      byType: {
        galaxy: { imaged: 0, total: 0 },
        nebula: { imaged: 0, total: 1 },
        cluster: { imaged: 1, total: 2 },
        other: { imaged: 0, total: 0 },
      },
      objects,
    }))));
  }

  test('the header carries the progress and the filters narrow the grid', async ({ page }) => {
    await mockBoard(page);
    await page.goto('/catalogs/berkeley');

    await expect(page.getByRole('heading', { name: 'Berkeley Open Clusters', level: 1 })).toBeVisible();
    const main = page.locator('#main-content');
    await expect(main.getByRole('link', { name: 'Catalogs' })).toBeVisible();
    await expect(page.getByText('1 / 3 Imaged')).toBeVisible();
    await expect(page.getByRole('button', { name: /Remaining\s*2/ })).toBeVisible();
    await expect(main.getByRole('link', { name: 'My Berkeley Open Clusters Catalog' })).toBeVisible();

    // The type breakdown is a filter in the toolbar, not a strip under the header.
    await page.getByRole('button', { name: /Filters/ }).click();
    await page.getByRole('button', { name: /Clusters 1\/2/ }).click();
    await expect(page.getByRole('button', { name: /Filters/ })).toContainText('1');
    await expect(page.getByText('Berkeley 3')).toHaveCount(0);
    await expect(page.getByText('Berkeley 2')).toBeVisible();
  });
});

test.describe('My catalog wall', () => {
  const tiles = Array.from({ length: 40 }, (_, i) => ({
    id: `M${i + 1}`,
    number: i + 1,
    name: `Object ${i + 1}`,
    typeClass: 'cluster',
    majorAxisArcmin: 20,
    dec: 20 + i,
    libraryObjectId: null,
    imaged: i < 23,
    inFrame: false,
    mergedIds: [],
    image: i < 23
      ? { path: `M${i + 1}/pic.jpg`, kind: i % 4 === 0 ? 'processed' : 'telescope', aspect: 1.4 }
      : null,
    span: { cols: i % 7 === 0 ? 2 : 1, rows: 1 },
    lastSessionDate: null,
    sessionCount: 0,
  }));

  async function mockWall(page: Page) {
    await mockAllRoutes(page);
    await page.route('**/api/catalogs/messier/wall', r => r.fulfill(json(ok({
      catalog: 'messier',
      label: 'Messier',
      total: 110,
      imagedCount: 23,
      tiles,
      overrides: {},
    }))));
    await page.route('**/api/catalogs/messier/progress', r => r.fulfill(json(ok({
      catalog: 'messier',
      label: 'Messier',
      total: 110,
      imagedCount: 23,
      imagedInFrameCount: 0,
      byType: {
        galaxy: { imaged: 0, total: 0 },
        nebula: { imaged: 0, total: 0 },
        cluster: { imaged: 0, total: 0 },
        other: { imaged: 0, total: 0 },
      },
      objects: [],
    }))));
  }

  test('the plain header carries progress and swaps to the edit controls', async ({ page }) => {
    await mockWall(page);
    await page.goto('/catalogs/messier/mine');

    const main = page.locator('#main-content');
    await expect(page.getByRole('heading', { name: 'My Messier Catalog', level: 1 })).toBeVisible();
    await expect(main.getByRole('link', { name: 'Messier board' })).toBeVisible();
    await expect(page.getByText('23 / 110 Imaged')).toBeVisible();
    await expect(page.getByText('21% Complete')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export poster' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Wall layout' })).toBeVisible();

    await page.getByRole('button', { name: 'Edit layout' }).click();
    await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit layout' })).toHaveCount(0);
    // The filters and the layout switch have no meaning while rearranging.
    await expect(page.getByRole('group', { name: 'Wall layout' })).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Show images' })).toHaveCount(0);
  });
});


