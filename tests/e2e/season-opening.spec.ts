import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, ok } from './fixtures/mocks';

/** Opens Retrospective on a date, with a number of nights in each year. */
async function open(page: Page, now: string, nightsByYear: Record<string, number>, address = '/season') {
  await mockAllRoutes(page);
  await page.clock.setFixedTime(new Date(now));
  await page.route(/^https?:\/\/[^/]+\/api(\/v1)?\/season\?/, r => {
    const q = new URL(r.request().url()).searchParams;
    const nights = nightsByYear[q.get('from')!.slice(0, 4)] ?? 0;
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({
      from: q.get('from'), to: q.get('to'),
      totals: { exposureSec: nights * 3600, frames: nights * 60, nights, nightsWithoutTime: 0, objects: nights && 1, newObjects: 0, finishedObjects: 0, finishedNotImaged: 0, images: 0 },
      unreadableFrames: 0, weatherStatus: 'ok', months: [], byTelescope: [], byFilter: [], objects: [], bestNights: [], images: [], previous: null, moments: [], highlights: [],
      weather: { known: 0, nights: 365, clearImaged: 0, clearMissed: 0, mixedImaged: 0, mixedMissed: 0, cloudyImaged: 0, cloudy: 0, imagedUnknown: 0 },
    })) });
  });
  await page.goto(address);
}

const title = (page: Page, year: number) => expect(page.getByRole('heading', { name: `${year} in Review` })).toBeVisible();
const filled = (page: Page) => expect(page.getByText('Hours by month')).toBeVisible();

test.describe('the year Retrospective opens on', () => {
  test('is last year in January, even with a night in the new one', async ({ page }) => {
    await open(page, '2027-01-02T12:00:00', { 2026: 79, 2027: 1 });
    await filled(page);
    await title(page, 2026);
    await page.getByRole('radio', { name: '2027' }).click();
    await title(page, 2027);
  });

  test('is this year from February', async ({ page }) => {
    await open(page, '2027-02-02T12:00:00', { 2026: 79, 2027: 1 });
    await filled(page);
    await title(page, 2027);
  });

  test('stays on last year after January while the new one has no nights', async ({ page }) => {
    await open(page, '2027-02-02T12:00:00', { 2026: 79 });
    await filled(page);
    await title(page, 2026);
  });

  test('is this year when neither has any, with no way offered to an empty one', async ({ page }) => {
    await open(page, '2027-01-02T12:00:00', {});
    await expect(page.getByText('Nothing imaged in 2027 yet.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'See 2026' })).toHaveCount(0);
  });

  test('is never changed when the address names a period, and an empty one leads to last year', async ({ page }) => {
    await open(page, '2027-01-02T12:00:00', { 2026: 79 }, '/season?from=2027-01-01&to=2027-12-31');
    await expect(page.getByText('Nothing imaged in 2027 yet.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'See 2026' })).toBeVisible();
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.getByRole('button', { name: 'See 2026' }).click();
    await filled(page);
    await title(page, 2026);
  });
});
