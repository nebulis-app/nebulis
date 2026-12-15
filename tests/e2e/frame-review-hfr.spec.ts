import { test, expect } from '@playwright/test';
import { mockAllRoutes, MOCK, json, ok } from './fixtures/mocks';

/** NINA's half flux radius is one hover away on a frame's star width, in camera pixels and arcseconds. */
const base = MOCK.sessionFiles.find(f => f.fileType === 'sub')!;
const name = 'Light_M42_30.0s_LP_20240315-193444.fit';
const file = { ...base, name, path: `/data/library/M42/2024-03-15/${name}`, downloadUrl: `/api/library/file?path=x`, timestamp: '20240315-193444' };
const metrics = {
  width: 1080, height: 1920, starCount: 933, fwhm: 2.3, elongation: 1.1, orientation: 0, background: 3546, noise: 98.8, gradient: 1,
  peakSNR: 17, streak: null, saturatedFraction: 0, ra: null, dec: null,
  hfr: 1.2, hfrSpread: 0.1, sensor: { binning: 2 }, rig: { camera: null, focal: null, scale: 1.5 },
};

async function open(page: import('@playwright/test').Page, m: Record<string, unknown>) {
  await mockAllRoutes(page);
  await page.route('**/api/library/observations/**', r => r.fulfill(json(ok({ ...MOCK.observationDetail, files: [file], subFiles: [file] }))));
  await page.route('**/api/library/objects/M42/sessions/*/frame-analysis{,?*}', r => r.fulfill(json(ok({
    objectId: 'M42', date: '2024-03-15',
    frames: [{ path: file.path, name, timestamp: file.timestamp, thumbUrl: null, downloadUrl: file.downloadUrl, file, metrics: m,
      verdict: { score: 90, grade: 'good', flags: [], reasons: [] }, review: null, kept: true }],
    reference: { stars: 933, fwhm: 2.3, elongation: 1.1, noise: 99, background: 3500, weak: false },
    measured: 1, total: 1, pending: 0, failures: {},
  }))));
  await page.goto('/observations/M42/2024-03-15');
  await page.getByRole('tab', { name: /sub-?frames/i }).or(page.getByRole('button', { name: /sub-?frames/i })).first().click();
  await page.getByRole('button', { name: /^All\s*1$/ }).click();
}

test('resting on the star width shows the HFR in camera pixels and arcseconds', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, metrics);
  const width = page.locator(`li[data-frame-path="${file.path}"] [aria-describedby]`).filter({ hasText: /^2\.3/ });
  await width.hover();
  await expect(page.getByRole('tooltip')).toHaveText('HFR 2.40 px, 1.80″ (half flux radius, as NINA measures it, in camera pixels)');
});

test('a frame measured before HFR existed shows no HFR', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const old: Record<string, unknown> = { ...metrics };
  delete old.hfr; delete old.hfrSpread;
  await open(page, old);
  const row = page.locator(`li[data-frame-path="${file.path}"]`);
  await expect(row.getByText('2.3', { exact: true })).toBeVisible();
  await expect(row.getByText(/HFR/)).toHaveCount(0);
});
