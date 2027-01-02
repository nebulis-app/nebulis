/**
 * The app-wide observing location in the top nav. The location is the active
 * site the forward-looking pages compute for; a recorded session keeps its own
 * site and is never rewritten by switching here (that precedence is covered by
 * tests/backend/observationCoords.test.ts).
 */
import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, MOCK, json, ok } from './fixtures/mocks';

const SITES = [
  MOCK.sites[0],
  {
    ...MOCK.sites[0],
    id: 'site-2',
    name: 'Roof',
    latitude: 40.71,
    longitude: -74.01,
    timezone: 'America/New_York',
    isDefault: false,
    sortOrder: 1,
  },
];

/** Serve two sites and persist a PUT to /sites/active, as the real server does. */
async function mockSites(page: Page) {
  await mockAllRoutes(page);
  let currentId = 'site-1';
  const writes: Array<{ siteId: string }> = [];
  await page.route('**/api/sites', r => r.fulfill(json(ok(SITES))));
  await page.route('**/api/sites/active', async r => {
    if (r.request().method() === 'PUT') {
      const body = r.request().postDataJSON() as { siteId: string };
      writes.push(body);
      currentId = body.siteId;
    }
    await r.fulfill(json(ok(SITES.find(s => s.id === currentId) ?? SITES[0])));
  });
  return writes;
}

test.describe('App-wide location', () => {
  test('one control in the nav switches the active site for the whole app', async ({ page }) => {
    const writes = await mockSites(page);
    await page.goto('/forecast');

    const picker = page.getByRole('button', { name: /Switch observing site: Backyard/ });
    await expect(picker).toBeVisible();

    await picker.click();
    await page.getByRole('menuitemradio', { name: 'Roof', exact: true }).click();

    await expect(page.getByRole('button', { name: /Switch observing site: Roof/ })).toBeVisible();
    expect(writes).toEqual([{ siteId: 'site-2' }]);

    // The choice is the server's active site, so another page shows it too.
    await page.goto('/planner');
    await expect(page.getByRole('button', { name: /Switch observing site: Roof/ })).toBeVisible();
  });

  test('the nav menu can create a location without going through Settings', async ({ page }) => {
    await mockSites(page);
    await page.goto('/forecast');

    await page.getByRole('button', { name: /Switch observing site: Backyard/ }).click();
    await page.getByRole('menuitem', { name: 'Add location' }).click();

    await expect(page.getByRole('dialog', { name: 'Add observing site' })).toBeVisible();
  });

  test('the location control is still reachable on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockSites(page);
    await page.goto('/forecast');

    // Icon-only in the bar, same menu underneath.
    const compact = page.getByRole('button', { name: /Switch observing site: Backyard/ });
    await expect(compact).toBeVisible();
    await compact.click();
    await expect(page.getByRole('menuitemradio', { name: 'Roof', exact: true })).toBeVisible();
  });

  test('a long site name truncates instead of stretching the menu off screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockSites(page);
    // Long enough to overflow the menu and the nav pill if neither capped.
    const long = {
      ...SITES[0],
      name: 'Prairie View - West Observatory on the Hill',
    };
    await page.route('**/api/sites', r => r.fulfill(json(ok([long, SITES[1]]))));
    await page.route('**/api/sites/active', r => r.fulfill(json(ok(long))));
    await page.goto('/forecast');

    const picker = page.getByRole('button', { name: new RegExp(`Switch observing site: ${long.name}`) });
    await expect(picker).toBeVisible();
    const pill = await picker.boundingBox();
    expect(pill).not.toBeNull();
    expect(pill!.x).toBeGreaterThanOrEqual(0);
    expect(pill!.x + pill!.width).toBeLessThanOrEqual(390 + 0.5);

    await picker.click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390 + 0.5);
    // The full name is still available on hover.
    await expect(menu.getByTitle(long.name)).toBeVisible();
  });

  test('the menu stays on screen on a narrow phone', async ({ page }) => {
    // The icon sits left of the menu's own width there, so a menu hung from its right edge ran off the left side.
    await page.setViewportSize({ width: 360, height: 800 });
    await mockSites(page);
    await page.goto('/forecast');
    await page.getByRole('button', { name: /Switch observing site: Backyard/ }).click();
    const box = await page.getByRole('menu').boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(360 + 0.5);
  });
});
