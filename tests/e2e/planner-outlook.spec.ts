import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, ok, json } from './fixtures/mocks';

// The Planner's week, month and year: the scale switch, the URL, both views, and a night opening the night planner.

function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

async function mockOutlook(page: Page, opts: { plannedNight?: string } = {}) {
  await page.route('**/api/planner/outlook**', route => {
    const url = new URL(route.request().url());
    const dates = datesBetween(url.searchParams.get('from')!, url.searchParams.get('to')!);
    return route.fulfill(json(ok({
      locationSet: true,
      from: dates[0],
      to: dates[dates.length - 1],
      nights: dates.map((date, i) => ({ date, darkStart: null, darkEnd: null, darkHours: 9.5, moonIllumination: (i * 7) % 100, moonPhase: 'Waxing Crescent' })),
      targets: [
        { id: 'M42', name: 'Orion Nebula', type: 'Emission Nebula', sources: ['wishlist'], hours: dates.map((_, i) => (i % 5) + 0.5), best: { from: dates[1], to: dates[3] }, opens: dates[0], closes: dates[dates.length - 1] },
        { id: 'M31', name: 'Andromeda Galaxy', type: 'Galaxy', sources: ['goal'], hours: dates.map(() => 0), best: null, opens: null, closes: null },
      ],
    })));
  });
  await page.route('**/api/planned-sessions**', route => {
    const night = opts.plannedNight;
    return route.fulfill(json(ok(night ? [{
      id: 1, objectId: 'M42', objectName: 'Orion Nebula', ra: 5.59, dec: -5.39, notes: '', framingSetup: null,
      startTime: `${night}T21:00:00.000Z`, endTime: `${night}T23:00:00.000Z`, createdAt: `${night}T00:00:00.000Z`, updatedAt: `${night}T00:00:00.000Z`,
    }] : [])));
  });
}

test.describe('Planner outlook', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  test('the night planner switches to a month of targets, kept in the URL', async ({ page }) => {
    await mockOutlook(page);
    await page.goto('/planner');
    await page.getByRole('radio', { name: 'Month' }).click();
    await expect(page).toHaveURL(/view=month/);
    const grid = page.getByTestId('outlook-targets');
    await expect(grid.getByRole('rowheader', { name: /M42/ })).toBeVisible();
    await expect(grid.getByText('Not usable in this range')).toBeVisible();
    await expect(page.getByTestId('outlook-legend')).toContainText('Usable hours');
    // The range moves with the arrows, and the URL follows.
    const title = await page.getByTestId('outlook-range').textContent();
    await page.getByRole('button', { name: 'Next month' }).click();
    await expect(page.getByTestId('outlook-range')).not.toHaveText(title!);
    await expect(page).toHaveURL(/at=\d{4}-\d{2}-\d{2}/);
  });

  test('a night of a target opens the night planner on that night, with the target looked up', async ({ page }) => {
    await mockOutlook(page);
    await page.goto('/planner?view=week&at=2027-01-13');
    await expect(page.getByTestId('outlook-range')).toContainText('2027');
    await page.getByRole('button', { name: /^M42, .*13/ }).click();
    await expect(page).toHaveURL(/\/planner$/);
    await expect(page.getByRole('radio', { name: 'Night' })).toBeChecked();
    await expect(page.getByRole('searchbox').or(page.getByPlaceholder(/search/i)).first()).toHaveValue('M42');
  });

  test('what is planned: a month grid with the block, a year of months, and back to the night', async ({ page }) => {
    await mockOutlook(page, { plannedNight: '2027-01-13' });
    await page.goto('/planner?view=month&show=planned&at=2027-01-10');
    const month = page.getByTestId('outlook-planned-month');
    await expect(month.getByText('M42 - Orion Nebula')).toBeVisible();
    await page.getByRole('radio', { name: 'Year' }).click();
    await expect(page).toHaveURL(/view=year/);
    await expect(page).toHaveURL(/show=planned/);
    const year = page.getByTestId('outlook-planned-year');
    await expect(year.locator('section')).toHaveCount(12);
    await expect(year.getByText('1 night planned')).toBeVisible();
    await page.getByRole('radio', { name: 'Night' }).click();
    await expect(page).toHaveURL(/\/planner$/);
  });
});
