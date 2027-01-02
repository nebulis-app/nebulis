import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, json, ok, MOCK } from './fixtures/mocks';

/**
 * Sticky elements across the app. They all depend on one thing that is easy to break without noticing: body must not be a scroll
 * container. Setting `overflow-x: hidden` on it once left every one of these scrolling away, with nothing failing and no error.
 */
const NAV_HEIGHT = 66;

async function open(page: Page, route: string, width = 1440, height = 800) {
  await page.setViewportSize({ width, height });
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  await page.goto(route);
}

/** Scrolls the window, trying again until the page has loaded enough to be that tall. */
async function scrollTo(page: Page, y: number) {
  await expect.poll(() => page.evaluate(top => {
    window.scrollTo({ top, behavior: 'instant' });
    return window.scrollY;
  }, y)).toBeGreaterThan(50);
}

const nav = (page: Page) => page.locator('nav.app-nav');

test.describe('sticky elements', () => {
  test('the main nav stays at the top on a page that scrolls', async ({ page }) => {
    await open(page, '/forecast');
    await expect(nav(page)).toBeVisible();
    await scrollTo(page, 300);
    expect((await nav(page).boundingBox())!.y).toBe(0);
  });

  test('a Gallery group header stops below the nav, not behind it', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('nebulis-library-group', 'catalog'));
    await page.setViewportSize({ width: 1440, height: 800 });
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    const many = Array.from({ length: 80 }, (_, i) => ({ ...MOCK.objects[0], id: `M${i + 1}`, catalogId: `M${i + 1}`, folderName: `M${i + 1}`, name: `Object ${i + 1}` }));
    await page.route('**/api/library/objects', r => r.fulfill(json(ok(many))));
    await page.goto('/library');
    const header = page.getByRole('button', { name: /Messier/ }).first();
    await expect(header).toBeVisible();
    await scrollTo(page, 700);
    const box = (await header.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(NAV_HEIGHT - 2);
    expect(box.y).toBeLessThan(NAV_HEIGHT + 10);
  });

  test('the bar back to all settings on a phone stays under the nav', async ({ page }) => {
    // /settings alone is the list of pages; the bar is on each page opened from it.
    await open(page, '/settings?tab=general', 390, 844);
    const bar = page.locator('div.sticky[class*="top-(--nav-h)"]').filter({ has: page.getByRole('button', { name: 'All settings' }) });
    await expect(bar).toBeVisible();
    await scrollTo(page, 400);
    const box = (await bar.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(NAV_HEIGHT - 2);
    expect(box.y).toBeLessThan(NAV_HEIGHT + 2);
  });

  test('the Catalog toolbar stops below the nav', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    const objects = Array.from({ length: 110 }, (_, i) => ({
      number: i + 1, id: `M${i + 1}`, ngcName: null, name: `Object ${i + 1}`, type: 'Galaxy', typeClass: 'galaxy', constellation: 'Orion', magnitude: 8, majorAxisArcmin: 10,
      ra: 5, dec: 10, isImaged: false, libraryObjectId: null, sessionCount: 0, imagedVia: null,
    }));
    await page.route('**/api/catalogs/messier/progress', r => r.fulfill(json(ok({ catalog: 'messier', label: 'Messier', total: 110, imagedCount: 0, imagedInFrameCount: 0, byType: {}, objects }))));
    await page.goto('/catalogs/messier');
    const toolbar = page.locator('div.sticky[class*="top-(--nav-h)"]').first();
    await expect(toolbar).toBeVisible();
    const before = (await toolbar.boundingBox())!;
    await scrollTo(page, 900);
    const box = (await toolbar.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(NAV_HEIGHT - 2);
    expect(box.y).toBeLessThan(NAV_HEIGHT + 2);
    // Still edge to edge once stuck.
    expect(box.width).toBe(before.width);
    expect(box.width).toBeGreaterThan(1300);
  });

  test('something scrolled to the top of the window stops clear of the nav', async ({ page }) => {
    await open(page, '/forecast');
    await expect(nav(page)).toBeVisible();
    const top = await page.evaluate(() => {
      const mark = document.createElement('div');
      mark.style.cssText = 'position:absolute;top:600px;height:10px;width:10px';
      document.body.appendChild(mark);
      mark.scrollIntoView({ block: 'start', behavior: 'instant' });
      return mark.getBoundingClientRect().top;
    });
    expect(top).toBeGreaterThanOrEqual(NAV_HEIGHT);
  });

  test('the page still never scrolls sideways', async ({ page }) => {
    for (const route of ['/forecast', '/settings', '/planner', '/explore', '/help']) {
      await open(page, route, 390, 844);
      await expect(nav(page)).toBeVisible();
      await page.waitForTimeout(300);
      await page.evaluate(() => window.scrollTo(500, 0));
      expect(await page.evaluate(() => window.scrollX), route).toBe(0);
    }
  });
});
