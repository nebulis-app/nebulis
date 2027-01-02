import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes } from './fixtures/mocks';

/**
 * Phone-width layout guard (390x844). Each check is one of the seams a
 * screenshot review found on a phone: a clipped type chip, a toolbar that
 * dropped a button onto its own row, a planner control stranded on its own
 * line, and a table that scrolls with nothing saying so.
 */
test.use({ viewport: { width: 390, height: 844 } });

async function pageOverflowsHorizontally(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
}

test.describe('Phone layout', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  test('library: no sideways page scroll, and the type chips are not clipped', async ({ page }) => {
    await page.goto('/library');
    await expect(page.getByText('Orion Nebula').first()).toBeVisible();

    expect(await pageOverflowsHorizontally(page)).toBe(false);

    const clipped = await page.locator('main a [title] > span.truncate').evaluateAll(nodes =>
      nodes
        .filter(n => n.scrollWidth > n.clientWidth + 1)
        .map(n => n.textContent),
    );
    expect(clipped).toEqual([]);
  });

  test('library: Add keeps its name and does not sit alone on a row', async ({ page }) => {
    await page.goto('/library');
    await expect(page.getByText('Orion Nebula').first()).toBeVisible();
    const add = page.getByRole('button', { name: 'Add', exact: true });
    const view = page.getByRole('button', { name: 'View', exact: true });
    await expect(add).toBeVisible();
    const addBox = await add.boundingBox();
    const viewBox = await view.boundingBox();
    expect(addBox).not.toBeNull();
    expect(viewBox).not.toBeNull();
    expect(Math.abs(addBox!.y - viewBox!.y)).toBeLessThan(8);
    // The word is hidden on a phone: the button is a compact icon.
    expect(addBox!.width).toBeLessThan(90);
  });

  test('forecast: the hourly table says it scrolls and can be reached', async ({ page }) => {
    await page.goto('/forecast');
    // The hour-by-hour table is folded away on the Tonight tab until asked for.
    await page.getByText('Hour by hour', { exact: true }).click();
    const table = page.locator('div[role="region"][tabindex="0"]').filter({ has: page.locator('table') });
    await expect(table).toBeVisible();
    await expect(page.getByText(/swipe sideways/i)).toBeVisible();
    expect(await table.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    expect(await pageOverflowsHorizontally(page)).toBe(false);
  });

  test('planner: the wishlist button shares the night strip row', async ({ page }) => {
    await page.goto('/planner');
    const previous = page.getByRole('button', { name: 'Previous night' });
    const wishlist = page.getByRole('button', { name: 'Wishlist', exact: true });
    await expect(wishlist).toBeVisible();
    const previousBox = await previous.boundingBox();
    const wishlistBox = await wishlist.boundingBox();
    expect(previousBox).not.toBeNull();
    expect(wishlistBox).not.toBeNull();
    // Same band: the wishlist button's top sits inside the strip's height.
    expect(wishlistBox!.y).toBeLessThan(previousBox!.y + previousBox!.height);
    expect(await pageOverflowsHorizontally(page)).toBe(false);
  });

  test('planner: details open from the expanded row, since the row has no info button', async ({ page }) => {
    await page.goto('/planner');
    await expect(page.getByText('Orion Nebula').first()).toBeVisible();
    await page.getByRole('button', { name: 'Show altitude and filters for Orion Nebula', exact: true }).click();
    const details = page.getByRole('button', { name: /show details for orion nebula/i });
    await expect(details).toBeVisible();
    await details.click();
    await expect(page.getByRole('button', { name: /add to tonight/i })).toBeVisible();
  });
});
