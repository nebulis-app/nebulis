/**
 * Top nav sizing. The strip follows the logo and the right-hand cluster sits at
 * the far edge, so whether its labels fit at full size is a question about the
 * room those two leave, not about how many items are turned on. These tests pin
 * that: the same items render full size on a wide screen and compact on a
 * narrow one. Settings and Help are not in the strip (Settings is an icon
 * button in the cluster, Help is in the profile menu), so they never count.
 *
 * Regression notes, each covered below:
 *  - sizing used to be `visibleNavItems.length > 8`, which shrank the bar on a
 *    2560px screen that had room to spare.
 *  - the strip used to be judged against the room mirrored about the bar's
 *    center. The logo is ~120px and the status cluster ~250px, so half the gap
 *    went unused and full-size labels rendered compact at 1470px even though
 *    they fit with room to spare.
 */
import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes } from './fixtures/mocks';

/** Control is left out on purpose: it only appears once a Seestar is set up, which the default mocks do not have, so it never
 *  adds to these widths. */
const ALL_NAV_IDS = [
  'home', 'library', 'projects', 'observations', 'forecast', 'planner',
  'explore', 'calibrations',
];

/** Seven items: every one except Calibrations, and Explore is shown. This is not the shipped default set (Forecast is
 *  off by default too); it is the width the "full size in the gap" case below was measured against, so it is pinned
 *  here on purpose. Changing these means re-checking that test's 1470px expectations. */
const DEFAULT_NAV_IDS = ALL_NAV_IDS.filter(id => id !== 'calibrations');

/** Turn every nav item in `ids` on. The seeded keys mark each hidden-by-default item's one-time default as
 *  already applied (and the Wishlist-into-Explore merge as already done), so the
 *  explicit `nebulis-nav-hidden` list below is what decides. Without them
 *  `applyDefaultSeeds` would force its own defaults over this list. Items
 *  missing from `nebulis-nav-order` are appended by useNavVisibility, so the
 *  hidden list is what actually removes one. */
async function seedNavItems(page: Page, ids: string[] = ALL_NAV_IDS) {
  await page.addInitScript(({ ids, allIds }) => {
    localStorage.setItem('nebulis-nav-order', JSON.stringify(ids));
    localStorage.setItem('nebulis-nav-hidden', JSON.stringify(allIds.filter(id => !ids.includes(id))));
    localStorage.setItem('nebulis-nav-forecast-default-seeded-v1', '1');
    localStorage.setItem('nebulis-nav-calibrations-default-seeded-v1', '1');
    localStorage.setItem('nebulis-nav-wishlist-merged-into-explore-v1', '1');
  }, { ids, allIds: ALL_NAV_IDS });
}

interface NavMetrics {
  items: number;
  fontSize: number;
  /** Positive means the strip has crossed into the logo (left) or the
   *  right-hand cluster (right). */
  overlapLeft: number;
  overlapRight: number;
}

async function navMetrics(page: Page): Promise<NavMetrics> {
  return page.locator('nav.app-nav').evaluate(() => {
    const bar = document.querySelector('nav.app-nav div.relative.flex.items-center') as HTMLElement;
    const strip = bar.querySelector('[data-nav-strip]') as HTMLElement;
    const logo = bar.querySelector('a') as HTMLElement;
    const right = bar.lastElementChild as HTMLElement;
    const stripRect = strip.getBoundingClientRect();
    return {
      items: strip.querySelectorAll('a').length,
      fontSize: parseFloat(getComputedStyle(strip.querySelector('a') as HTMLElement).fontSize),
      overlapLeft: Math.round(logo.getBoundingClientRect().right - stripRect.left),
      overlapRight: Math.round(stripRect.right - right.getBoundingClientRect().left),
    };
  });
}

test.describe('Top nav sizing', () => {
  test('keeps full-size labels when the bar has room for them', async ({ page }) => {
    await seedNavItems(page);
    await mockAllRoutes(page);
    await page.setViewportSize({ width: 2560, height: 900 });
    await page.goto('/planner');

    const metrics = await navMetrics(page);
    expect(metrics.items).toBe(ALL_NAV_IDS.length);
    // text-sm (0.875rem), not the compact text-xs. Wide screens grow the root font (index.css), so 14px only holds at 1920px.
    const rootPx = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    expect(metrics.fontSize).toBeCloseTo(rootPx * 0.875, 1);
    expect(metrics.overlapLeft).toBeLessThan(0);
    expect(metrics.overlapRight).toBeLessThan(0);
  });

  test('tightens the same items when there is not room', async ({ page }) => {
    await seedNavItems(page);
    await mockAllRoutes(page);
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.goto('/planner');
    // The telescope and site buttons arrive after the first paint and take room from the tabs.
    await expect(page.locator('nav.app-nav .lucide-map-pin').filter({ visible: true }).first()).toBeVisible();

    // The first commit renders at full size and the layout effect corrects it
    // before paint, so poll rather than read once.
    await expect.poll(async () => (await navMetrics(page)).fontSize).toBe(12);
    expect((await navMetrics(page)).items).toBe(ALL_NAV_IDS.length);
  });

  test('stays full size when the labels fit the gap', async ({ page }) => {
    // 1470px laptop window, default nav set: the labels fit between the logo
    // and the status cluster. Judging the strip against the room mirrored
    // about the bar's center once made this render compact.
    await seedNavItems(page, DEFAULT_NAV_IDS);
    await mockAllRoutes(page);
    await page.setViewportSize({ width: 1470, height: 900 });
    await page.goto('/planner');

    await expect.poll(async () => (await navMetrics(page)).fontSize).toBe(14);
    const metrics = await navMetrics(page);
    expect(metrics.items).toBe(DEFAULT_NAV_IDS.length);
    expect(metrics.overlapLeft).toBeLessThan(-12);
    expect(metrics.overlapRight).toBeLessThan(0);
  });

  test('a compact strip stays clear of the logo and the cluster', async ({ page }) => {
    // Every item on at the narrowest desktop width: too tight for full-size
    // labels, and the compact ones still have to sit between their neighbors.
    await seedNavItems(page);
    await mockAllRoutes(page);
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto('/planner');

    await expect.poll(async () => (await navMetrics(page)).fontSize).toBe(12);
    const metrics = await navMetrics(page);
    expect(metrics.overlapLeft).toBeLessThan(0);
    expect(metrics.overlapRight).toBeLessThan(0);
  });

  test('tabs that do not fit go under More, and come back when there is room', async ({ page }) => {
    // Polish has the longest labels, and every page is switched on.
    const ids = [...ALL_NAV_IDS, 'sky', 'logbook'];
    await page.addInitScript(order => {
      localStorage.setItem('nebulis-language', 'pl');
      localStorage.setItem('nebulis-nav-order', JSON.stringify(order));
      localStorage.setItem('nebulis-nav-hidden', '[]');
      for (const id of ['forecast', 'calibrations', 'sky', 'logbook']) localStorage.setItem(`nebulis-nav-${id}-default-seeded-v1`, '1');
      localStorage.setItem('nebulis-nav-wishlist-merged-into-explore-v1', '1');
    }, ids);
    await mockAllRoutes(page);
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto('/planner');

    const more = page.locator('[data-nav-strip]').getByRole('button');
    await expect(more).toBeVisible();
    const metrics = await navMetrics(page);
    expect(metrics.items).toBeLessThan(ids.length);
    expect(metrics.overlapRight).toBeLessThan(0);
    await more.click();
    await expect(page.locator('[data-nav-strip] ul a')).toHaveCount(ids.length - metrics.items);
    await page.screenshot({ path: 'test-results/nav-more.png', clip: { x: 0, y: 0, width: 1024, height: 320 } });
    await page.locator('[data-nav-strip] ul a').last().click();
    await expect(page).toHaveURL('/logbook');

    await page.setViewportSize({ width: 1920, height: 900 });
    await expect(more).toHaveCount(0);
    expect((await navMetrics(page)).items).toBe(ids.length);
  });

  test('the Navigation bar list leaves out Settings and Help, and Help cannot be hidden', async ({ page }) => {
    await seedNavItems(page);
    // A browser that had switched Help off while it was still in the list.
    await page.addInitScript(() => localStorage.setItem('nebulis-nav-hidden', JSON.stringify(['help'])));
    await mockAllRoutes(page);
    await page.setViewportSize({ width: 1470, height: 900 });
    await page.goto('/settings?tab=general');

    const list = page.locator('section[data-setting-label="Navigation bar"]');
    await expect(list.getByRole('switch', { name: 'Library' })).toBeVisible();
    await expect(list.getByRole('switch', { name: 'Settings' })).toHaveCount(0);
    await expect(list.getByRole('switch', { name: 'Help' })).toHaveCount(0);

    await expect(page.locator('nav.app-nav').getByRole('link', { name: 'Help' })).toBeVisible();
  });

  test('the phone menu still leads to Settings, which has no icon at that width', async ({ page }) => {
    await seedNavItems(page, ['library']);
    await mockAllRoutes(page);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/planner');

    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/settings/);
  });

  test('Settings and Help are out of the strip but still reachable', async ({ page }) => {
    await seedNavItems(page);
    await mockAllRoutes(page);
    await page.setViewportSize({ width: 1470, height: 900 });
    await page.goto('/planner');

    const strip = page.locator('[data-nav-strip]');
    await expect(strip.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await expect(strip.getByRole('link', { name: 'Help' })).toHaveCount(0);

    const nav = page.locator('nav.app-nav');
    await expect(nav.getByRole('link', { name: 'Settings' })).toBeVisible();
    await nav.getByRole('link', { name: 'Help' }).click();
    await expect(page).toHaveURL('/help?section=tour-planner');
  });
});
