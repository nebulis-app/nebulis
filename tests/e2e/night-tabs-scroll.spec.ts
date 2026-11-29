import { test, expect } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, MOCK, json, ok } from './fixtures/mocks';

/** Picking a tab on a night changes what is under the tabs, never where the tabs are, as on the object page. */
const stacked = MOCK.sessionFiles[0];
const images = Array.from({ length: 24 }, (_, i) => ({
  ...stacked, type: 'image', fileType: 'image', name: `shot_${i}.jpg`, path: `M42/2024-03-15/shot_${i}.jpg`,
}));
const sub = MOCK.sessionFiles.find(f => f.fileType === 'sub')!;

for (const scroll of ['top', 'partway'] as const) {
  for (const width of [390, 1280]) {
    test(`tabs stay put when switching, from ${scroll} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await mockAdminAuth(page);
      await mockAllRoutes(page);
      await page.route('**/api/library/observations/**', r =>
        r.fulfill(json(ok({ ...MOCK.observationDetail, files: [...images, sub], subFiles: [sub] }))));
      await page.route('**/api/library/objects/M42/sessions/*/frame-analysis{,?*}', r => r.fulfill(json(ok({
        objectId: 'M42', date: '2024-03-15', frames: [], reference: null, measured: 0, total: 0, pending: 0, failures: {},
      }))));
      await page.goto('/observations/M42/2024-03-15');
      const list = page.getByRole('tablist', { name: 'Session files' });
      await expect(list).toBeVisible();
      await page.waitForLoadState('networkidle');
      if (scroll === 'partway') {
        // Tabs in the upper middle of the window, the images below them.
        await list.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 200));
      }
      const where = () => list.evaluate(el => Math.round(el.getBoundingClientRect().top));
      const start = await where();
      for (const name of [/^Sub-frames/, /^Processed/, /^Images/, /^Processed/]) {
        await page.getByRole('tab', { name }).evaluate(el => (el as HTMLElement).click());
        await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
        await page.waitForTimeout(300);
        expect(await where(), `after ${name}`).toBe(start);
      }
    });
  }
}
