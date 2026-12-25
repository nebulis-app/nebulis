import { test, expect } from '@playwright/test';
import { mockAllRoutes, mockViewerAuth } from './fixtures/mocks';

/** Below the sidebar's width, /settings is a list of every page and each page has a way back to it. */
test.describe('Settings on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a sub-page is one tap from the list, and back returns to where the list was', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/settings');
    const menu = page.getByRole('navigation', { name: 'Settings' });
    for (const name of ['General', 'Telescopes', 'Observing sites', 'Updates', 'About']) await expect(menu.getByRole('button', { name })).toBeAttached();
    await menu.getByRole('button', { name: 'DB Backups' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /DB Backups/ })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Back up now' })).toBeVisible();
    await expect(menu).toBeHidden();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await page.getByRole('button', { name: 'All settings' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(menu).toBeVisible();
  });

  test('a link to one page opens it, and back still leads to the list', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/settings?tab=hardware');
    await expect(page.getByRole('heading', { level: 1, name: 'Telescopes' })).toBeVisible();
    await page.getByRole('button', { name: 'All settings' }).click();
    await expect(page.getByRole('navigation', { name: 'Settings' })).toBeVisible();
  });

  test('an unsaved change survives going back to the list', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/settings');
    await page.getByRole('button', { name: 'General' }).click();
    await page.getByRole('button', { name: '°C' }).click();
    await page.getByRole('button', { name: 'All settings' }).click();
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible();
  });

  test('a viewer sees only the pages open to them', async ({ page }) => {
    await mockAllRoutes(page);
    await mockViewerAuth(page);
    await page.goto('/settings');
    const menu = page.getByRole('navigation', { name: 'Settings' });
    await expect(menu.getByRole('button', { name: 'General' })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'DB Backups' })).toHaveCount(0);
  });
});
