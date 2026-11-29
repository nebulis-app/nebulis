import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, MOCK, json, ok } from './fixtures/mocks';

/** Two flags and a decision are the most a row holds; none of it may run over the File column. */
const base = MOCK.sessionFiles.find(f => f.fileType === 'sub')!;
const name = 'Light_NGC7000_r1c1_30.0s_LP_20241123-194142.fit';
const file = {
  ...base, name, path: `/data/library/M42/2024-03-15/${name}`,
  downloadUrl: `/api/library/file?path=/data/library/M42/2024-03-15/${name}`, timestamp: '20240315-193444',
};
const metrics = { width: 1080, height: 1920, starCount: 933, fwhm: 3, elongation: 1.6, orientation: 0, background: 3546, noise: 98.8, gradient: 1, peakSNR: 17, streak: null, saturatedFraction: 0, ra: null, dec: null };
const frame = {
  path: file.path, name, timestamp: file.timestamp, thumbUrl: null, downloadUrl: file.downloadUrl, file, metrics,
  verdict: { score: 64, grade: 'bad', flags: ['trails', 'soft', 'clouds'], reasons: [] }, review: 'reject', kept: false,
};

/** Two places show the list: the night page, and the object page, which has a sidebar and so less room. */
async function open(page: Page, where: 'night' | 'object') {
  await mockAllRoutes(page);
  await page.route('**/api/library/observations/**', r =>
    r.fulfill(json(ok({ ...MOCK.observationDetail, files: [file], subFiles: [file] }))));
  await page.route('**/api/library/objects/M42/sessions/*/frame-analysis{,?*}', r => r.fulfill(json(ok({
    objectId: 'M42', date: '2024-03-15', frames: [frame],
    reference: { stars: 933, fwhm: 2, elongation: 1.2, noise: 99, background: 3500, weak: false },
    measured: 1, total: 1, pending: 0, failures: {},
  }))));
  if (where === 'night') {
    await page.goto('/observations/M42/2024-03-15');
  } else {
    await page.route('**/api/library/objects/*/media**', r => r.fulfill(json(ok({
      counts: { all: 1, processed: 0, telescope: 0, nights: 1, sub: 1, project: 0, video: 0 },
      facets: { telescopes: [], filters: [], nights: [{ date: '2024-03-15', count: 1 }], formats: [] },
      groups: [{ key: '2024-03-15', label: '2024-03-15', date: '2024-03-15', telescope: null, count: 1, subCount: 1, frames: 1, exposure: null, integrationSec: null, pinned: false }],
      items: [{
        id: 'f1', kind: 'sub', objectId: 'M42', name, date: '2024-03-15', telescope: null, exposure: null, filter: null,
        frameCount: null, format: 'FIT', size: 1000, capturedAt: null, isFavorite: false, previewable: true, path: file.path,
        thumbUrl: null, previewUrl: null, downloadUrl: file.downloadUrl, isImage: false, isFits: true, groupKey: '2024-03-15', file,
      }],
      total: 1, nextOffset: null,
    }))));
    await page.goto('/object/M42?view=media');
  }
  await page.getByRole('tab', { name: /sub-?frames/i }).or(page.getByRole('button', { name: /sub-?frames/i })).first().click();
  await page.getByRole('button', { name: /^All\s*1$/ }).click();
}

for (const where of ['night', 'object'] as const) {
  for (const width of [1000, 1100, 1280, 1470, 1920]) {
    for (const previews of [false, true]) {
      test(`${where} page at ${width}px${previews ? ' with previews' : ''}: the row fits its columns`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, where);
        if (previews) await page.getByRole('button', { name: 'Previews' }).click();
        const row = page.locator(`li[data-frame-path="${file.path}"] > div`);
        await expect(row).toBeVisible();
        await row.scrollIntoViewIfNeeded();
        const found = await row.evaluate(el => {
          const cells = Array.from(el.children) as HTMLElement[];
          const flags = cells[cells.length - 2];
          const box = flags.getBoundingClientRect();
          const spill = Math.max(...Array.from(flags.children)
            .filter(c => !c.classList.contains('sr-only'))
            .map(c => c.getBoundingClientRect().right - box.right));
          // How far the last column runs past the table that clips it.
          const table = el.closest('ul')!.parentElement!.parentElement!;
          const cut = cells[cells.length - 1].getBoundingClientRect().right - table.getBoundingClientRect().right;
          const headers = Array.from(document.querySelectorAll('[data-testid="frame-columns"] [role="columnheader"]'))
            .map(h => h.getBoundingClientRect());
          const headerOverlap = Math.max(...headers.slice(1).map((h, i) => headers[i].right - h.left));
          return {
            time: cells[el.children.length === 13 ? 2 : 1].textContent ?? '',
            timeSpill: cells[el.children.length === 13 ? 2 : 1].scrollWidth - cells[el.children.length === 13 ? 2 : 1].clientWidth,
            spill: Math.round(spill), cut: Math.round(cut), headerOverlap: Math.round(headerOverlap),
            table: Math.round(table.clientWidth), flags: Math.round(box.width),
            file: Math.round(cells[cells.length - 1].getBoundingClientRect().width),
            rowHeight: Math.round(el.getBoundingClientRect().height),
          };
        });
        console.log(where, width, previews ? 'previews' : 'plain', JSON.stringify(found));
        if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${where}-${width}${previews ? '-previews' : ''}.png` });
        expect(found.time).toMatch(/\d:34:44/);
        expect(found.timeSpill, 'time over the score').toBeLessThanOrEqual(0);
        expect(found.spill, 'chips over the next column').toBeLessThanOrEqual(0);
        expect(found.headerOverlap, 'headers over each other').toBeLessThanOrEqual(0);
        // Below 1000px the table scrolls sideways on purpose; from there up nothing may be cut off.
        expect(found.cut, 'row cut off on the right').toBeLessThanOrEqual(0);
      });
    }
  }
}
