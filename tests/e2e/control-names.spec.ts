/**
 * Every button, link and field needs a name a screen reader can say. A placeholder alone does not count: it goes away
 * as soon as something is typed.
 */
import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes } from './fixtures/mocks';

const PAGES = ['/', '/library', '/library/gallery', '/library/albums', '/observations', '/observations/new', '/planner', '/forecast', '/explore', '/projects',
  '/logbook', '/storage', '/object/M42', '/object/M42/compare', '/settings', '/settings?tab=hardware', '/settings?tab=log', '/settings?tab=integrations',
  '/settings?tab=account&section=users', '/settings?tab=account&section=sso', '/settings?tab=sky&section=sites', '/settings?tab=alerts'];

const unnamed = (page: Page): Promise<string[]> => page.evaluate(() => {
  // innerText, so a label hidden at this width does not count.
  const textOf = (el: Element | null): string => (el instanceof HTMLElement ? el.innerText : '').trim()
    || [...(el?.querySelectorAll('img[alt], [aria-label], svg title') ?? [])].map(n => n.getAttribute('alt') || n.getAttribute('aria-label') || n.textContent || '').join('').trim();
  return [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=switch], [role=combobox]')]
    .filter(el => el.checkVisibility() && !el.closest('[aria-hidden="true"], .leaflet-container'))
    .filter(el => {
      if (el.getAttribute('aria-label')?.trim() || el.getAttribute('title')?.trim()) return false;
      if ((el.getAttribute('aria-labelledby') ?? '').split(/\s+/).some(id => id && textOf(document.getElementById(id)))) return false;
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
        return ![...(el.labels ?? [])].some(label => textOf(label));
      }
      return !textOf(el);
    })
    .map(el => el.outerHTML.replace(/\s+/g, ' ').slice(0, 220));
});

for (const width of [1280, 390]) {
  test.describe(`names of controls at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });
    for (const path of PAGES) {
      test(path, async ({ page }) => {
        await mockAllRoutes(page);
        await page.goto(path);
        await expect(page.locator('main')).toBeVisible();
        await page.waitForTimeout(700);
        expect(await unnamed(page)).toEqual([]);
      });
    }
  });
}
