import { test, expect } from '@playwright/test';
import { mockAllRoutes, ok } from './fixtures/mocks';

const json = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(data)) });

/** The printed object page lists the nights the object page counts, with the time shot, and names the rest in one line. */
test('prints every counted night with its time, and says how many are left out', async ({ page }) => {
  await mockAllRoutes(page);
  await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/reports\/integration\/M42/, r => r.fulfill(json({
    objectId: 'M42', totalFrames: 220, totalExposureSec: 4500, totalFormatted: '1h 15m',
    sessions: [
      { date: '2026-10-01', frames: 100, exposureSec: 900, subFrames: 0, subFrameSec: 0 },
      { date: '2026-10-09', frames: 120, exposureSec: 3600, subFrames: 120, subFrameSec: 3600 },
    ],
    nightsWithoutPicture: ['2026-10-12'],
  })));
  await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/library\/objects\/M42\/integration\/filters/, r => r.fulfill(json({ objectId: 'M42', totalFrames: 220, totalExposureSec: 4500, unreadableFrames: 0, filters: [] })));
  await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/library\/objects\/M42\/stacking-export\/plan/, r => r.fulfill(json({ groups: [] })));
  await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/.*frame-analysis/, r => r.fulfill(json({ nights: [] })));
  await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/journal/, r => r.fulfill(json([])));
  await page.goto('/print/object/M42');

  const rows = page.getByRole('table').last().getByRole('row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText('1h');
  await expect(rows.nth(2)).toContainText('15m');
  await expect(page.getByText('1 more night has no picture and is not counted.')).toBeVisible();
});

/**
 * A report is ink on white paper from every theme. Night used to repaint the sheet near black and leave the ink dark
 * (1.12:1), on screen and on paper alike.
 */
for (const theme of ['dark', 'dark-classic', 'light', 'space', 'night'] as const) {
  test(`the ${theme} theme prints dark ink on white paper, with labels that can be read`, async ({ page }) => {
    await mockAllRoutes(page);
    await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/journal/, r => r.fulfill(json([
      { id: 'j1', night: '2026-10-09', at: '2026-10-10T03:12:00.000Z', kind: 'observation', body: 'Steady seeing after midnight.', objectId: null, createdAt: '2026-10-10T03:12:00.000Z', updatedAt: '2026-10-10T03:12:00.000Z' },
      { id: 'j2', night: '2026-10-09', at: '2026-10-10T04:30:00.000Z', kind: 'problem', body: 'Dew on the lens.', objectId: null, createdAt: '2026-10-10T04:30:00.000Z', updatedAt: '2026-10-10T04:30:00.000Z' },
    ])));
    await page.addInitScript(value => window.localStorage.setItem('nebulis-theme', value), theme === 'dark' ? 'dark-neutral' : theme);
    await page.goto('/print/logbook');
    const sheet = page.locator('[data-print-document]');
    await expect(sheet.getByText('Dew on the lens.')).toBeVisible();
    await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${theme}\\b`));

    const measure = () => sheet.evaluate(el => {
      const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!;
      const lum = (css: string) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = css;
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
          .map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      };
      const paper = lum(getComputedStyle(el).backgroundColor);
      const texts = Array.from(el.querySelectorAll('*')).filter(n => Array.from(n.childNodes).some(c => c.nodeType === 3 && c.textContent?.trim()));
      return { paper, filter: getComputedStyle(el).filter, worst: Math.min(...texts.map(n => (paper + 0.05) / (lum(getComputedStyle(n).color) + 0.05))) };
    });

    const screen = await measure();
    expect(screen.paper).toBe(1);
    expect(screen.worst).toBeGreaterThanOrEqual(4.5);
    // On screen Night dims the whole sheet, as it does a book's pages. Paper stays as it is.
    expect(screen.filter !== 'none').toBe(theme === 'night');

    await page.emulateMedia({ media: 'print' });
    const paper = await measure();
    expect(paper.paper).toBe(1);
    expect(paper.worst).toBeGreaterThanOrEqual(4.5);
    expect(paper.filter).toBe('none');
  });
}
