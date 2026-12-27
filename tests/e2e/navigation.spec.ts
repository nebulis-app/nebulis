/**
 * Navigation & layout tests — verifies that all routes are reachable,
 * the nav bar is always present, and cross-page links work correctly.
 */
import { test, expect } from '@playwright/test';
import { mockAllRoutes } from './fixtures/mocks';

const PAGES = [
  { path: '/', name: 'Home' },
  { path: '/library', name: 'Library' },
  { path: '/observations', name: 'Observations' },
  { path: '/planner', name: 'Planner' },
  { path: '/storage', name: 'Storage' },
  { path: '/forecast', name: 'Forecast' },
  { path: '/settings', name: 'Settings' },
];

test.describe('Navigation', () => {
  for (const { path, name } of PAGES) {
    test(`${name} page loads without error (${path})`, async ({ page }) => {
      await mockAllRoutes(page);
      await page.goto(path);
      // No uncaught error, heading or main content visible
      await expect(page.locator('body')).not.toContainText(/unexpected application error|cannot read/i);
      await expect(page.locator('h1, h2, main').first()).toBeVisible();
    });
  }

  test('logo navigates home', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/settings');

    await page.locator('nav.app-nav').getByRole('link', { name: 'Nebulis', exact: true }).click();
    await expect(page).toHaveURL('/');
  });

  test('nav bar is visible on all pages', async ({ page }) => {
    await mockAllRoutes(page);
    for (const { path } of PAGES) {
      await page.goto(path);
      await expect(page.locator('nav.app-nav')).toBeVisible();
    }
  });

  test('observations nav link goes to /observations', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/library');
    await page.getByRole('link', { name: /observations/i }).click();
    await expect(page).toHaveURL('/observations');
  });

  test('planner nav link goes to /planner', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/library');
    await page.getByRole('link', { name: /planner/i }).click();
    await expect(page).toHaveURL('/planner');
  });

  test('/storage opens the Storage tab in Settings for an admin', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/storage');
    await expect(page).toHaveURL('/settings?tab=storage');
    await expect(page.getByText('500 GB total', { exact: true })).toBeVisible();
  });

  test('a page taken off the bar is in no menu, but the search box finds it', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('nebulis-nav-hidden', JSON.stringify(['calibrations'])));
    await mockAllRoutes(page);
    await page.goto('/library');
    const bar = page.locator('nav.app-nav');
    await expect(bar.getByRole('link', { name: 'Library' })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+k');
    await page.keyboard.type('Calibrations');
    await expect(page.getByRole('option', { name: /Calibrations/ }).first()).toBeVisible();
    await page.keyboard.press('Escape');

    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await expect(page.getByRole('link', { name: 'Planner' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Calibrations' })).toHaveCount(0);
  });

  test('the Settings icon in the top bar goes to /settings', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/library');
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(page).toHaveURL('/settings');
  });

  test('the Help icon in the top bar opens the guide for the current page', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/planner');
    await page.getByRole('link', { name: 'Help', exact: true }).click();
    await expect(page).toHaveURL('/help?section=tour-planner');
  });

  test('should apply the night theme when Night is picked from the profile menu', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/library');

    // The theme picker lives in the avatar dropdown ("Profile & settings").
    const profileBtn = page.getByRole('button', { name: 'Profile & settings' });
    await expect(profileBtn).toBeVisible();
    await profileBtn.click();
    for (const label of ['Light', 'Dark', 'Space', 'Night']) {
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
    }

    await page.getByRole('button', { name: 'Night', exact: true }).click();
    // useTheme puts the theme id on <html> and persists it.
    await expect(page.locator('html')).toHaveClass(/(^|\s)night(\s|$)/);
    expect(await page.evaluate(() => localStorage.getItem('nebulis-theme'))).toBe('night');
  });

  test('object detail → session detail → back to object', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/object/M42');

    // Navigate into a session. Session detail now lives at
    // /observations/:objectId/:date, and the card is labeled with the
    // formatted night ("Fri, Mar 15") rather than the raw date.
    await page.getByRole('link', { name: /Mar 15/ }).click();
    await expect(page).toHaveURL(/\/observations\/M42\/2024-03-15/);

    // The session hero's breadcrumb links back to the object.
    await page.getByRole('link', { name: /Orion Nebula/i }).click();
    await expect(page).toHaveURL('/object/M42');
  });

  test('gallery → object detail → observations → back flow', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/library');

    // Gallery → Object detail
    await page.getByText('Orion Nebula').first().click();
    await expect(page).toHaveURL('/object/M42');

    // Object detail → gallery via breadcrumb
    await page.locator('a[href="/library"]').first().click();
    await expect(page).toHaveURL('/library');
  });

  test('a route change updates the document title and moves focus to main', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/');
    await expect(page).toHaveTitle('Home · Nebulis');
    await page.locator('nav.app-nav').getByRole('link', { name: 'Library', exact: true }).click();
    await expect(page).toHaveURL('/library');
    await expect(page).toHaveTitle('Library · Nebulis');
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('MAIN');
  });

  test('telescope online status indicator is visible in nav', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/library');
    // The status pill is the tour anchor, so it is unambiguous even when the
    // nav also contains other icons and the word "online" appears elsewhere.
    const statusPill = page.locator('[data-tour-anchor="top-nav-sync"]');
    await expect(statusPill).toBeVisible();
    await expect(statusPill).toContainText(/online/i);
  });
});
