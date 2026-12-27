import { test, expect, type Request } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth } from './fixtures/mocks';

const json = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data }) });

test.describe('UI settings saved on the server', () => {
  test('a signed-in user gets their saved theme and language in a browser with no local settings', async ({ page }) => {
    await mockAllRoutes(page);
    await mockAdminAuth(page);
    await page.route('**/api/preferences/ui', r => r.fulfill(json({ 'nebulis-theme': 'light', 'nebulis-language': 'de' })));

    await page.goto('/settings');

    await expect(page.locator('html')).toHaveClass(/\blight\b/);
    // The page is in German: the display language picker has its German name.
    await expect(page.getByRole('combobox', { name: 'Anzeigesprache' })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('nebulis-theme'))).toBe('light');
  });

  test('someone who used Dark before the grays keeps the navy, and can choose the gray one', async ({ page }) => {
    await mockAllRoutes(page);
    await mockAdminAuth(page);
    const saved: Record<string, string> = { 'nebulis-theme': 'dark' };
    await page.route('**/api/preferences/ui', r => {
      if (r.request().method() === 'PATCH') Object.assign(saved, r.request().postDataJSON());
      return r.fulfill(json(saved));
    });

    await page.goto('/settings?tab=general');
    const html = page.locator('html');
    await expect(html).toHaveClass(/\bdark-classic\b/);
    await expect(page.getByText('Dark (classic)', { exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('classic.png') });

    await page.getByText('Dark', { exact: true }).click();
    await expect(html).not.toHaveClass(/dark-classic/);
    await expect.poll(() => saved['nebulis-theme']).toBe('dark-neutral');
    await page.reload();
    await expect(page.getByText('Dark (classic)', { exact: true })).toBeVisible();
    await expect(html).not.toHaveClass(/dark-classic/);
    await page.screenshot({ path: test.info().outputPath('dark.png') });
  });

  test('a change is sent to the server', async ({ page }) => {
    await mockAllRoutes(page);
    await mockAdminAuth(page);
    const patches: unknown[] = [];
    await page.route('**/api/preferences/ui', r => {
      const req: Request = r.request();
      if (req.method() === 'PATCH') {
        const body: unknown = req.postDataJSON();
        patches.push(body);
        return r.fulfill(json(body));
      }
      return r.fulfill(json({}));
    });

    await page.goto('/settings');
    await page.getByRole('combobox', { name: /display language/i }).selectOption('fr');

    await expect.poll(() => patches.some(p => (p as Record<string, string>)['nebulis-language'] === 'fr')).toBe(true);
  });
});
