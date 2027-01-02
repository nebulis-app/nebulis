import { test, expect } from '@playwright/test';
import { mockAllRoutes } from './fixtures/mocks';

test.describe('Help search', () => {
  test.beforeEach(async ({ page }) => { await mockAllRoutes(page); });

  test('/ focuses it, and Enter opens the guide at the part that matched', async ({ page }) => {
    await page.goto('/help');
    const box = page.getByRole('combobox', { name: 'Search Help' });
    await expect(box).toBeVisible();
    await page.keyboard.press('/');
    await expect(box).toBeFocused();
    await box.fill('dew heater');
    await expect(page.getByRole('option').first()).toContainText('Dew heater');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/section=control-setup/);
    await expect(page.getByRole('heading', { name: 'Dew heater.' }).or(page.getByText('Dew heater.', { exact: true })).first()).toBeInViewport();
    await expect(box).toHaveValue('');
  });

  test('says so when nothing matches, and fits a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/help');
    await page.getByRole('combobox', { name: 'Search Help' }).fill('zzzz');
    await expect(page.getByText('No guide mentions that')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
});

test('the side panel opens What\'s new for the running version', async ({ page }) => {
  await mockAllRoutes(page);
  await page.route('**/api/meta/version', r => r.fulfill({ json: { ok: true, data: { version: '2.4.1' } } }));
  // Already seen, so the popup does not open by itself over the page.
  await page.route('**/api/preferences/last-seen-version', r => r.fulfill({ json: { ok: true, data: { lastSeenVersion: '2.4.1' } } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/help');
  await page.getByRole('button', { name: "What's new in 2.4" }).click();
  await expect(page.getByRole('dialog', { name: /What's new/i })).toBeVisible();
});
