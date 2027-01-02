import { test, expect, type Page } from '@playwright/test';
import { MOCK, mockAdminAuth, mockAllRoutes, json, ok } from './fixtures/mocks';

/**
 * Switching to a short tab from far down the page holds the panel tall, so the tabs stay where they were. The hold is
 * for the switch only: scrolling back up takes the empty space away instead of leaving it under the short tab.
 */
function picture(n: number) {
  const name = `Stacked_${n + 10}_M31_30.0s_LP_20261102-000000.jpg`;
  const path = `M31/2026-11-02/${name}`;
  return {
    id: `telescope:${n}`, kind: 'telescope', objectId: MOCK.catalogEntry.id, recordId: null, name, date: '2026-11-02', telescope: null,
    exposure: null, filter: null, frameCount: null, format: 'JPEG', size: 1000, capturedAt: '2026-11-03T10:00:00Z', isFavorite: false,
    previewable: true, path, thumbUrl: '/api/library/thumb/x', previewUrl: '/api/library/thumb/x', downloadUrl: `/api/library/files/${n}`,
    isImage: true, isFits: false, hasHistory: false, groupKey: 'all', file: { name, path, size: 1000, date: '2026-11-02' },
  };
}

async function open(page: Page) {
  const items = Array.from({ length: 48 }, (_, i) => picture(i));
  await mockAllRoutes(page);
  await mockAdminAuth(page);
  await page.route('**/api/library/objects/*/media**', r => {
    const short = new URL(r.request().url()).searchParams.get('tab') === 'project';
    const shown = short ? [] : items;
    return r.fulfill(json(ok({
      counts: { all: items.length, sub: 0, stack: items.length, processed: 0, video: 0, project: 1 }, nightCount: 1,
      facets: { telescopes: [], filters: [], nights: [], formats: [], panels: [] },
      groups: [{ key: 'all', label: 'all', date: null, telescope: null, count: shown.length, subCount: 0, frames: 0, exposure: null, integrationSec: null, integrationSource: null, pinned: false, panels: [] }],
      items: shown, total: shown.length, nextOffset: null,
    })));
  });
  // Tall enough that what follows the tabs does not fill the window under a short one.
  await page.setViewportSize({ width: 1280, height: 1200 });
  await page.goto(`/object/${MOCK.catalogEntry.id}?view=media&tab=all`);
  await page.waitForLoadState('networkidle');
}

/** The panel's held height, or 0 when nothing is held. */
const held = (page: Page) => page.getByRole('tablist', { name: 'Media type' }).evaluate(el => {
  const panel = el.closest('section')?.querySelector<HTMLElement>('div[style*="min-height"]');
  return panel ? parseFloat(panel.style.minHeight) : 0;
});

/** The empty space a hold leaves under the content. A hold shorter than the content is still set, but nobody can see it. */
const emptySpace = (page: Page) => page.evaluate(() => Math.max(0, ...[...document.querySelectorAll<HTMLElement>('div[style*="min-height"]')].map(el => {
  const min = el.style.minHeight;
  const tall = el.offsetHeight;
  el.style.minHeight = '';
  const natural = el.offsetHeight;
  el.style.minHeight = min;
  return tall - natural;
})));

test('a short tab opened from far down keeps the tabs in place, and scrolling up takes the empty space away', async ({ page }) => {
  await open(page);
  const tabs = page.getByRole('tablist', { name: 'Media type' });
  // Well down the page: the tabs near the top of the window, pictures under them.
  await tabs.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 80));
  await page.mouse.move(10, 10);
  const top = () => tabs.evaluate(el => Math.round(el.getBoundingClientRect().top));

  await page.getByRole('tab', { name: /^(Processing files|Projects)/ }).click();
  await expect(page.getByRole('tab', { name: /^(Processing files|Projects)/ })).toHaveAttribute('aria-selected', 'true');
  await page.waitForTimeout(300);
  // Where the page puts the tabs after a switch is not this test's business; that it stays there is.
  const settled = await top();
  await page.waitForTimeout(300);
  expect(await top()).toBe(settled);
  await expect(tabs).toBeInViewport();
  const first = await held(page);
  expect(first).toBeGreaterThan(0);

  // Scrolling up shrinks the hold by as much, and the hold never comes back when scrolling down again.
  await page.evaluate(() => window.scrollBy(0, -150));
  await expect.poll(() => held(page)).toBeLessThan(first);
  const shrunk = await held(page);
  await page.evaluate(() => window.scrollBy(0, 100));
  await page.waitForTimeout(200);
  expect(await held(page)).toBeLessThanOrEqual(shrunk);

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => emptySpace(page)).toBe(0);
});

test('a long tab is left alone while scrolling, since there is no empty space to take away', async ({ page }) => {
  await open(page);
  const tabs = page.getByRole('tablist', { name: 'Media type' });
  await tabs.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 80));
  // All is the long tab. The space is only worked out on a switch, so leave it and come back.
  await page.getByRole('tab', { name: /^Nights/ }).click();
  await page.getByRole('tab', { name: /^All/ }).click();
  await expect(page.getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'true');
  await page.waitForLoadState('networkidle');
  const first = await held(page);
  expect(first).toBeGreaterThan(0);

  await page.evaluate(() => window.scrollBy(0, -50));
  await page.waitForTimeout(200);
  expect(await held(page)).toBe(first);
});

test('the night page lets go of the space under a short tab too', async ({ page }) => {
  const stacked = MOCK.sessionFiles[0];
  const images = Array.from({ length: 48 }, (_, i) => ({
    ...stacked, type: 'image', fileType: 'image', name: `shot_${i}.jpg`, path: `M42/2024-03-15/shot_${i}.jpg`,
  }));
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  await page.route('**/api/library/observations/**', r =>
    r.fulfill(json(ok({ ...MOCK.observationDetail, files: images, subFiles: [] }))));
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto('/observations/M42/2024-03-15');
  const list = page.getByRole('tablist', { name: 'Session files' });
  await expect(list).toBeVisible();
  await page.waitForLoadState('networkidle');
  await list.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 80));
  const nightHeld = () => list.evaluate(el => {
    const panel = el.closest<HTMLElement>('div[style*="min-height"]');
    return panel ? parseFloat(panel.style.minHeight) : 0;
  });

  await page.getByRole('tab', { name: /^Processed/ }).evaluate(el => (el as HTMLElement).click());
  await expect(page.getByRole('tab', { name: /^Processed/ })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(nightHeld).toBeGreaterThan(0);
  const first = await nightHeld();

  await page.evaluate(() => window.scrollBy(0, -150));
  await expect.poll(nightHeld).toBeLessThan(first);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => emptySpace(page)).toBe(0);
});
