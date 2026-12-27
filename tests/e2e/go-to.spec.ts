import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockViewerAuth } from './fixtures/mocks';

/** The app's one search box: Cmd+K or Ctrl+K, or the magnifier in the top bar. */
const box = (page: Page) => page.getByRole('dialog', { name: 'Search' });
/** The shortcut only works once the app is up, which the button shows. */
async function openBox(page: Page) {
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
}
const field = (page: Page) => box(page).getByRole('combobox', { name: 'Search' });

test.describe('Search from anywhere', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await page.route('**/api/explore/search**', r => r.fulfill({ json: { ok: true, data: { results: [], total: 0, constellation: null, locationSet: true } } }));
  });

  test('the shortcut opens it, Escape closes it, and the page behind is unchanged', async ({ page }) => {
    await page.goto('/library');
    await openBox(page);
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(box(page)).toBeHidden();
    await expect(page).toHaveURL(/\/library$/);
  });

  test('typing the start of a page name and pressing Enter opens that page', async ({ page }) => {
    await page.goto('/library');
    await openBox(page);
    await field(page).fill('plan');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/planner/);
  });

  test('an object opens its page', async ({ page }) => {
    await page.goto('/observations');
    await openBox(page);
    await field(page).fill('m42');
    await expect(box(page).getByRole('option').first()).toContainText('M42');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/object\/M42/);
  });

  test('a setting opens on its own page in Settings, also from inside Settings', async ({ page }) => {
    await page.goto('/library');
    await openBox(page);
    await field(page).fill('database backups');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/tab=storage&section=backups/);
    await expect(page.getByRole('button', { name: 'Back up now' })).toBeVisible();
    await openBox(page);
    await field(page).fill('display language');
    await page.keyboard.press('Enter');
    await expect(page.getByText('Display language').first()).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Back up now' })).toBeVisible();
  });

  test('on a phone the magnifier opens it and an action runs', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/library');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await field(page).fill('theme light');
    await box(page).getByRole('option', { name: 'Theme: Light' }).click();
    await expect(box(page)).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('nebulis-theme'))).toBe('light');
  });

  test('a viewer is not offered what only an administrator can do', async ({ page }) => {
    await mockViewerAuth(page);
    await page.goto('/library');
    await openBox(page);
    await field(page).fill('add an observation');
    await expect(box(page).getByText('Nothing matches')).toBeVisible();
    await field(page).fill('database backups');
    await expect(box(page).getByText('Nothing matches')).toBeVisible();
  });
});
