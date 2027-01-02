import { test, expect, type Page } from '@playwright/test';
import { buildClimateMock, json, mockAllRoutes, ok } from './fixtures/mocks';

const card = (page: Page) => page.getByRole('region', { name: 'Ten years of clear nights' });
type Climate = ReturnType<typeof buildClimateMock>;
const answer = (page: Page, change: Partial<Climate>) =>
  page.route('**/api/forecast/climate**', r => r.fulfill(json(ok({ ...buildClimateMock(), ...change }))));

test.describe('Ten years of clear nights', () => {
  test.beforeEach(async ({ page }) => { await mockAllRoutes(page); });

  test('gives the next 30 nights, the best months and a bar per month', async ({ page }) => {
    await page.goto('/forecast?tab=site');
    await expect(card(page).getByText('About 146 clear nights a year. Best months: July to September, about 17 clear nights each. Weakest: February, about 8.')).toBeVisible();
    await expect(card(page).getByText(/^Best five nights in a row: .+ to .+\. They were clear \d+% of the time, with the Moon at most \d+% lit\. Of the next 28 nights, about \d+ are usually clear/)).toBeVisible();
    const nights = card(page).getByRole('list', { name: /next 30 nights/ }).getByRole('button');
    await expect(nights).toHaveCount(30);
    await nights.nth(3).hover();
    await expect(card(page).getByText(/: clear \d+% of the time\. Moon \d+% lit, /)).toBeVisible();
    // Five best nights and three best months carry the tinted best-run class; the rest stay neutral.
    await expect(card(page).locator('.chart-bar-best')).toHaveCount(8);
    const months = card(page).getByRole('list', { name: 'Clear nights per month' }).getByRole('button');
    await expect(months).toHaveCount(12);
    await months.nth(7).hover();
    await expect(card(page).getByText('Clear nights in August: 18 on average, 13 in the worst year (2023), 23 in the best (2018).')).toBeVisible();
  });

  test('another cloud limit asks the server again and is remembered', async ({ page }) => {
    const asked: (string | null)[] = [];
    page.on('request', r => { if (r.url().includes('/forecast/climate')) asked.push(new URL(r.url()).searchParams.get('maxCloudCover')); });
    await page.goto('/forecast?tab=site');
    await card(page).getByLabel('Clouds that count as clear').selectOption('40');
    await expect.poll(() => asked).toEqual(['30', '40']);
    await page.reload();
    await expect(card(page).getByLabel('Clouds that count as clear')).toHaveValue('40');
  });

  test('says how far the archive got, and when years are missing after a failure', async ({ page }) => {
    const none = { yearsWithData: 0, clearNightsPerYear: null, months: buildClimateMock().months.map(m => ({ ...m, clearNightsMean: null, clearNightsMin: null, clearNightsMax: null })) };
    await answer(page, { ...none, loading: { done: 3, total: 10 } } as unknown as Partial<Climate>);
    await page.goto('/forecast?tab=site');
    await expect(card(page).getByText('Fetching the weather archive: 3 of 10 years.')).toBeVisible();
    await answer(page, { yearsWithData: 7 });
    await page.reload();
    await expect(card(page).getByText('7 of 10 years are in. Nebulis tries again for the rest.')).toBeVisible();
    await expect(card(page).getByRole('heading', { name: 'Month by month' })).toBeVisible();
  });

  test('an object page gives its best weeks under a clear sky, and steps by week with the keyboard', async ({ page }) => {
    await page.goto('/object/M42');
    const chart = page.getByRole('slider', { name: 'Clear hours a night, week by week' });
    await expect(chart).toBeVisible();
    await expect(page.getByText('412 h', { exact: true })).toBeVisible();
    await expect(page.getByText('Nov 19 – Feb 25')).toBeVisible();
    await expect(chart).toHaveAttribute('aria-valuetext', /^This week: about /);
    await chart.press('Home');
    await expect(chart).toHaveAttribute('aria-valuetext', /^Week of Jan 1: |^This week: /);
    await chart.press('ArrowRight');
    await expect(chart).toHaveAttribute('aria-valuetext', /^Week of Jan 8: |^This week: /);
  });
});
