import { test, expect } from '@playwright/test';
import { mockAllRoutes, ok } from './fixtures/mocks';

const SEASON = {
  from: '2026-01-01', to: '2026-12-31',
  totals: { exposureSec: 36_000, frames: 240, nights: 3, nightsWithoutTime: 0, objects: 1, newObjects: 1, finishedObjects: 0, finishedNotImaged: 0, images: 0 },
  unreadableFrames: 12, weatherStatus: 'ok', months: [{ month: '2026-09', exposureSec: 36_000, nights: 3 }],
  byTelescope: [], byFilter: [], objects: [], bestNights: [],
  images: [{ id: 'i1', objectId: 'M42', objectName: 'Orion Nebula', title: 'Orion Nebula', addedAt: '2026-11-15T12:00:00Z', url: '/favicon.svg', previewUrl: '/favicon.svg', path: '' }],
  previous: null, moments: [],
  highlights: [{ kind: 'mostTime', objectId: 'M31', objectName: 'Andromeda Galaxy', url: '/favicon.svg', previewUrl: '/favicon.svg', exposureSec: 36_000 }],
  weather: { known: 0, nights: 365, clearImaged: 0, clearMissed: 0, mixedImaged: 0, mixedMissed: 0, cloudyImaged: 0, cloudy: 0, imagedUnknown: 0 },
};

/**
 * Retrospective wears the theme on screen and is ink on white on paper. The printed reports' fixed colors once reached it on
 * screen as well: navy cards in Dark, and white text on a white page in Night.
 */
for (const theme of ['dark', 'dark-classic', 'light', 'space', 'night'] as const) {
  test(`Retrospective keeps the ${theme} theme on screen and prints on white`, async ({ page }) => {
    await mockAllRoutes(page);
    await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/season\?/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(SEASON)) }));
    await page.addInitScript(value => window.localStorage.setItem('nebulis-theme', value), theme === 'dark' ? 'dark-neutral' : theme);
    await page.goto('/season');
    const sheet = page.locator('[data-season-print]');
    const card = page.locator('[aria-labelledby="season-months"]');
    await expect(card).toBeVisible();
    await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`));

    // On screen the page has the same palette as the app around it.
    const palette = (el: Element) => ['--color-white', '--color-slate-400', '--color-slate-800', '--color-slate-900'].map(name => getComputedStyle(el).getPropertyValue(name).trim());
    expect(await sheet.evaluate(palette)).toEqual(await page.locator('html').evaluate(palette));
    await expect(sheet).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(sheet).toHaveCSS('filter', 'none');

    await page.emulateMedia({ media: 'print' });
    await expect(sheet).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(card.getByRole('heading')).toHaveCSS('color', 'rgb(15, 23, 42)');
    // A caption lies on a dark picture, so it stays white.
    await expect(sheet.locator('figcaption').getByText('Andromeda Galaxy')).toHaveCSS('color', 'rgb(255, 255, 255)');
    // Night's red light stays on the screen: its bars and pictures print in the colors Dark prints.
    await expect(sheet.locator('img').first()).toHaveCSS('filter', 'none');
    if (theme === 'dark' || theme === 'night') await expect(card.locator('.chart-bar').first()).toHaveCSS('background-color', 'rgb(100, 116, 139)');
  });
}

test('the month bars are drawn to one scale, and long lists open on request', async ({ page }) => {
  const objects = Array.from({ length: 14 }, (_, i) => ({
    objectId: `NGC${i + 1}`, name: `NGC ${i + 1}`, catalogId: null, type: null, exposureSec: 3600, frames: 60, nights: 1,
    firstNight: '2026-09-01', lastNight: '2026-09-01', isNew: true, finished: false, thumbnailUrl: '/favicon.svg', previewUrl: '/favicon.svg', isReference: false,
  }));
  const months = [['2026-09', 64], ['2026-10', 91], ['2026-11', 95]].map(([month, h]) => ({ month, exposureSec: Number(h) * 3600, nights: 5 }));
  await mockAllRoutes(page);
  await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/season\?/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ ...SEASON, months, objects })) }));
  await page.goto('/season');
  const bars = page.locator('[data-month-bar]');
  await expect(bars).toHaveCount(3);
  const heights = await bars.evaluateAll(els => els.map(el => el.getBoundingClientRect().height));
  expect(heights[0] / heights[2]).toBeCloseTo(64 / 95, 1);
  expect(heights[1] / heights[2]).toBeCloseTo(91 / 95, 1);
  expect(heights[1]).toBeLessThan(heights[2]);

  const tiles = page.locator('[aria-labelledby="season-objects"] a');
  await expect(tiles).toHaveCount(10);
  await page.getByRole('button', { name: 'Show all 14 objects' }).click();
  await expect(tiles).toHaveCount(14);
  await page.getByRole('button', { name: 'Show fewer' }).click();
  await expect(tiles).toHaveCount(10);
});

test('pictures open on the newest of each object, and Show all pictures adds the rest', async ({ page }) => {
  const image = (id: string, objectId: string, objectName: string, addedAt: string) =>
    ({ id, objectId, objectName, title: objectName, addedAt, url: '/favicon.svg', previewUrl: '/favicon.svg', path: '' });
  const images = [
    image('a1', 'M31', 'Andromeda Galaxy', '2026-11-01T12:00:00Z'),
    image('a2', 'M31', 'Andromeda Galaxy', '2026-11-10T12:00:00Z'),
    image('a3', 'M42', 'Orion Nebula', '2026-11-05T12:00:00Z'),
  ];
  await mockAllRoutes(page);
  await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/season\?/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ ...SEASON, images })) }));
  await page.goto('/season');
  const section = page.locator('[aria-labelledby="season-images"]');
  const tiles = section.locator('a');
  // Two objects, one tile each: the newest M31 (a2) first, then M42 (a3).
  await expect(tiles).toHaveCount(2);
  await expect(tiles.nth(0)).toHaveAttribute('href', '/object/M31');
  await expect(tiles.nth(1)).toHaveAttribute('href', '/object/M42');
  await section.getByRole('button', { name: 'Show all 3 pictures' }).click();
  await expect(tiles).toHaveCount(3);
  await section.getByRole('button', { name: 'Show fewer' }).click();
  await expect(tiles).toHaveCount(2);
});

test('a best night opens that night with its score, and a moment across New Year shows the year', async ({ page }) => {
  const bestNight = { kind: 'bestNight', night: '2026-11-07', score: 86, objectId: 'M31', objectName: 'Andromeda Galaxy', url: '/favicon.svg', previewUrl: '/favicon.svg', favorite: false, isReference: false };
  const moments = [{ kind: 'longestNight', night: '2025-12-24', objectId: 'M42', objectName: 'Orion Nebula', exposureSec: 7200 }];
  await mockAllRoutes(page);
  await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/season\?/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ ...SEASON, from: '2025-10-01', to: '2026-03-31', highlights: [bestNight], moments })) }));
  await page.goto('/season?from=2025-10-01&to=2026-03-31');
  const best = page.getByRole('region', { name: 'Highlights' }).locator('figure').filter({ hasText: 'Best night' });
  await expect(best.locator('a')).toHaveAttribute('href', '/observations/M31/2026-11-07');
  await expect(best).toContainText('Best night · score 86');
  await expect(best).toContainText('Andromeda Galaxy');
  const moment = page.locator('[aria-labelledby="season-moments"] li a');
  await expect(moment).toHaveAttribute('href', '/observations/M42/2025-12-24');
  await expect(moment.locator('span').first()).toContainText('2025');
  await expect(moment).toContainText('Longest night');
});

test('keeps the period on screen, dimmed, while the next one loads', async ({ page }) => {
  const object = (objectId: string, name: string) => ({
    objectId, name, catalogId: null, type: null, exposureSec: 3600, frames: 60, nights: 1,
    firstNight: '2026-09-01', lastNight: '2026-09-01', isNew: true, finished: false, thumbnailUrl: '/favicon.svg', previewUrl: '/favicon.svg', isReference: false,
  });
  let calls = 0;
  let release = () => {};
  await mockAllRoutes(page);
  await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/season\?/, async r => {
    calls += 1;
    if (calls === 1) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ ...SEASON, objects: [object('NGC1', 'First Period')] })) });
    await new Promise<void>(resolve => { release = resolve; });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ ...SEASON, objects: [object('NGC2', 'Second Period')] })) });
  });
  // Dates of its own: on December 31 "this year" is already the last 12 months, and nothing would load.
  await page.goto('/season?from=2025-10-01&to=2026-03-31');
  await expect(page.locator('[aria-labelledby="season-objects"]')).toContainText('First Period');
  await page.getByRole('radio', { name: 'Last 12 months' }).click();
  await expect.poll(() => calls).toBe(2);
  const body = page.locator('[data-season-print] [aria-busy]');
  await expect(body).toHaveAttribute('aria-busy', 'true');
  await expect(body).toContainText('First Period');
  release();
  await expect(body).toHaveAttribute('aria-busy', 'false');
  await expect(body).toContainText('Second Period');
});

test('the line about unreadable sub-frames can be read in Light', async ({ page }) => {
  await mockAllRoutes(page);
  await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/season\?/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(SEASON)) }));
  await page.addInitScript(() => window.localStorage.setItem('nebulis-theme', 'light'));
  await page.goto('/season');
  const line = page.getByText('12 sub-frames could not be read');
  await expect(line).toBeVisible();
  const contrast = await line.evaluate(el => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!;
    const lum = (css: string) => {
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
        .map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    };
    return (lum(getComputedStyle(document.body).backgroundColor) + 0.05) / (lum(getComputedStyle(el).color) + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
});
