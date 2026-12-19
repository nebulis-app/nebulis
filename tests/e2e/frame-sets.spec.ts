import { test, expect, type Page } from '@playwright/test';
import { MOCK, mockAdminAuth, mockAllRoutes, json, ok } from './fixtures/mocks';

/**
 * The object page's Subframes tab cut by setting (#189): one row per setting over every night, as a stacking program
 * groups the frames, and the same review list as a night's for one setting's frames from all the nights.
 *
 * Two nights of M42, each with 10 s frames at gain 40 and 90 s frames at gain 60.
 */

const NIGHTS = ['2026-11-20', '2026-11-18'];

function frame(night: string, i: number, exposure: string, bad: boolean) {
  const name = `Light_M42_${exposure}_${night.replace(/-/g, '')}-21${String(i).padStart(2, '0')}00.fit`;
  const path = `/data/library/M42/${night}/${name}`;
  return {
    path, name, timestamp: `${night.replace(/-/g, '')}-21${String(i).padStart(2, '0')}00`, thumbUrl: null, night,
    downloadUrl: `/api/library/file?path=${encodeURIComponent(path)}`,
    file: { name, path, type: 'fits', size: 1, fileType: 'sub' },
    metrics: {
      width: 1080, height: 1920, starCount: bad ? 40 : 500, fwhm: 3.1, elongation: 1.1, orientation: 0,
      background: 900, noise: 12, gradient: 1, peakSNR: 30, streak: null, saturatedFraction: 0, ra: null, dec: null,
    },
    verdict: {
      score: bad ? 18 : 92, grade: bad ? 'bad' : 'good', flags: bad ? ['clouds'] : [],
      reasons: bad ? [{ flag: 'clouds', stars: 40, typical: 500, percentFewer: 92, brighterSky: false }] : [],
    },
    comparisonSet: exposure === '10.0s' ? 'l|10.0s|cam|600|1080x1920|gain:40' : 'l|90.0s|cam|600|1080x1920|gain:60',
    review: null as 'keep' | 'reject' | null,
    kept: !bad,
  };
}

// Per night: three 10 s frames (the first one cloudy) and two 90 s frames.
const SHORT = NIGHTS.flatMap(n => [0, 1, 2].map(i => frame(n, i, '10.0s', i === 0)));
const LONG = NIGHTS.flatMap(n => [3, 4].map(i => frame(n, i, '90.0s', false)));
const slim = (f: ReturnType<typeof frame>) => ({ path: f.path, review: f.review, verdict: { grade: f.verdict.grade, flags: f.verdict.flags } });
const SETS = [
  { key: SHORT[0].comparisonSet, filter: 'L', exposure: '10.0s', gain: 40, camera: 'ZWO ASI2600MM Pro', width: 1080, height: 1920, panel: null, nights: NIGHTS, frames: SHORT.map(slim) },
  { key: LONG[0].comparisonSet, filter: 'L', exposure: '90.0s', gain: 60, camera: 'ZWO ASI2600MM Pro', width: 1080, height: 1920, panel: null, nights: NIGHTS, frames: LONG.map(slim) },
];

const nightGroup = (date: string, frames: number) => ({
  key: date, label: date, date, telescope: { id: 'rig-1', name: 'Refractor', color: '#f59e0b' },
  count: frames, subCount: frames, frames, exposure: null, integrationSec: 0, integrationSource: 'subs' as const, pinned: false,
});
const media = {
  counts: { all: 10, processed: 0, telescope: 0, nights: 2, sub: 10, project: 0, video: 0 },
  nightCount: 2,
  facets: { telescopes: [], filters: [], nights: NIGHTS.map(date => ({ date, count: 5 })), formats: [] },
  groups: NIGHTS.map(n => nightGroup(n, 5)),
  items: [], total: 10, nextOffset: null,
};

async function openSubframes(page: Page) {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  await page.route('**/api/library/objects/*/media**', r => r.fulfill(json(ok({ ...media, totals: media.counts }))));
  await page.route('**/api/library/objects/M42/sessions', r => r.fulfill(json(ok(
    NIGHTS.map(date => ({ ...MOCK.sessions[0], id: date, date, subFrameCount: 5 })),
  ))));
  await page.route('**/api/library/objects/M42/frame-analysis/nights**', r => r.fulfill(json(ok({
    objectId: 'M42',
    nights: NIGHTS.map(date => {
      const frames = [...SHORT, ...LONG].filter(f => f.night === date);
      return { date, total: frames.length, measured: frames.length, pending: 0, failures: {}, frames: frames.map(slim) };
    }),
  }))));
  await page.route('**/api/library/objects/M42/frame-analysis/sets**', r => r.fulfill(json(ok({ objectId: 'M42', sets: SETS }))));
  await page.route('**/api/library/objects/M42/frame-analysis/set?**', r => {
    const key = new URL(r.request().url()).searchParams.get('key');
    const frames = key === SETS[0].key ? SHORT : LONG;
    return r.fulfill(json(ok({
      objectId: 'M42', objectIds: ['M42'], key, nights: NIGHTS, frames, measured: frames.length, total: frames.length,
      graded: true, pending: 0, failures: {},
    })));
  });
  await page.goto('/object/M42?view=media&tab=sub');
}

const settingRow = (page: Page, title: string) => page.getByRole('list', { name: "Settings of this object's frames" }).getByRole('listitem').filter({ hasText: title });

test.describe('Object page: frames by setting', () => {
  test('lists one row per setting over every night, with what is left to decide', async ({ page }) => {
    await openSubframes(page);
    await page.getByRole('button', { name: 'By setting' }).click();
    await expect(page.getByRole('button', { name: 'By setting' })).toHaveAttribute('aria-pressed', 'true');
    await expect(settingRow(page, 'L · 10.0s · gain 40')).toContainText('2 nights');
    await expect(settingRow(page, 'L · 10.0s · gain 40')).toContainText('6 frames');
    await expect(settingRow(page, 'L · 10.0s · gain 40')).toContainText('2 to decide · 2 bad');
    await expect(settingRow(page, 'L · 90.0s · gain 60')).toContainText('All decided');
  });

  test('opens one setting as a review list of its frames from every night, and goes back', async ({ page }) => {
    await openSubframes(page);
    await page.getByRole('button', { name: 'By setting' }).click();
    await settingRow(page, 'L · 10.0s · gain 40').getByRole('button').click();
    await expect(page.getByRole('heading', { name: /L · 10\.0s · gain 40/ })).toBeVisible();
    // The list opens on what is left to decide, as a night's does: the cloudy 10 s frame of each night.
    await expect(page.getByText('2 frames still need a decision')).toBeVisible();
    // Every 10 s frame of both nights, and none of the 90 s ones.
    await page.getByRole('button', { name: /^All\s*6$/ }).click();
    for (const f of SHORT) await expect(page.locator(`[data-frame-path="${f.path}"]`)).toHaveCount(1);
    for (const f of LONG) await expect(page.locator(`[data-frame-path="${f.path}"]`)).toHaveCount(0);
    await page.getByRole('button', { name: 'All settings' }).click();
    await expect(settingRow(page, 'L · 90.0s · gain 60')).toBeVisible();
  });

  test('goes back to the nights', async ({ page }) => {
    await openSubframes(page);
    await page.getByRole('button', { name: 'By setting' }).click();
    await page.getByRole('button', { name: 'By night' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'November 20' })).toBeVisible();
  });
});
