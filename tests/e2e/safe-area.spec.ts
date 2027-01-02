import { test, expect } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth } from './fixtures/mocks';

/** An iPhone Home Screen app draws under the status bar. A desktop browser has no inset, so the test sets it. */
test.use({ viewport: { width: 390, height: 844 } });

test('the top bar and what sticks under it clear the status bar', async ({ page }) => {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  await page.goto('/settings');
  await page.locator('#main-content').getByRole('button', { name: 'General' }).first().click();
  await page.evaluate(() => document.documentElement.style.setProperty('--safe-top', '47px'));

  const logo = page.locator('nav.app-nav a').first();
  expect((await logo.boundingBox())!.y).toBeGreaterThanOrEqual(47);

  // SettingsPageBar scrolls to the top and focuses its heading when the page opens. Wait for that effect to finish
  // before scrolling, or it can land after the wheel and reset the scroll to the top (leaving the bar unstuck at 112px).
  await expect(page.locator('#main-content h1')).toBeFocused();

  const sticky = page.locator('#main-content .sticky').first();
  await page.mouse.wheel(0, 900);
  await expect.poll(async () => Math.round((await sticky.boundingBox())!.y)).toBe(111);

  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  await expect.poll(async () => Math.round((await page.locator('.app-nav ~ div.sticky').first().boundingBox())!.y)).toBe(111);
});
