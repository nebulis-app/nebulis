import { test, expect } from '@playwright/test';
import { mockAllRoutes, ok, buildClimateMock } from './fixtures/mocks';

test.describe('Ten years of clear nights', () => {
  test('the forecast page gives the coming weeks, the best months and a bar per month', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/forecast');
    await page.getByRole('tab', { name: 'My site' }).click();
    const card = page.getByRole('region', { name: /ten years of clear nights/i });
    await expect(card).toBeVisible();
    await expect(card.getByText(/next four weeks, in a usual year/i)).toBeVisible();
    await expect(card.getByText(/best months here: july to september, about 16 clear nights a month/i)).toBeVisible();
    await expect(card.getByText(/weakest: may, about 9/i)).toBeVisible();
    await expect(card.getByText(/about 164 clear nights a year/i)).toBeVisible();
    // One bar per month, each drawn with a width, each naming its month and its spread.
    const bars = card.getByRole('list', { name: /clear nights by month/i }).getByRole('button');
    await expect(bars).toHaveCount(12);
    for (let i = 0; i < 12; i++) expect((await bars.nth(i).boundingBox())?.width ?? 0).toBeGreaterThan(20);
    await card.getByRole('button', { name: /^August ·/ }).hover();
    await expect(card.getByText('August · 18 clear nights on average · 13 in 2023, 23 in 2018')).toBeVisible();
  });

  test('the forecast page lays out the next 30 nights with the Moon and the best stretch', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/forecast');
    await page.getByRole('tab', { name: 'My site' }).click();
    const card = page.getByRole('region', { name: /ten years of clear nights/i });
    await expect(card.getByRole('heading', { name: /the next 30 nights/i })).toBeVisible();
    await expect(card.getByText(/^Best stretch: .+ to .+\. \d+% of those nights were clear in past years, and the Moon is at most \d+% lit\.$/)).toBeVisible();
    const nights = card.getByRole('list', { name: /chance of a clear night for each of the next 30 nights/i }).getByRole('button');
    await expect(nights).toHaveCount(30);
    for (let i = 0; i < 30; i += 7) expect((await nights.nth(i).boundingBox())?.width ?? 0).toBeGreaterThan(8);
    await nights.nth(3).hover();
    await expect(card.getByText(/ · clear \d+% of years · Moon \d+%, /)).toBeVisible();
    await expect(card.getByRole('heading', { name: /month by month/i })).toBeVisible();
  });

  test('a stricter or looser cloud limit asks the server again and is remembered', async ({ page }) => {
    await mockAllRoutes(page);
    const asked: string[] = [];
    await page.route('**/api/forecast/climate**', r => {
      asked.push(new URL(r.request().url()).searchParams.get('maxCloudCover') ?? '');
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(buildClimateMock())) });
    });
    await page.goto('/forecast');
    await page.getByRole('tab', { name: 'My site' }).click();
    const card = page.getByRole('region', { name: /ten years of clear nights/i });
    await expect(card.getByText(/clear nights a year/i)).toBeVisible();
    await card.getByLabel(/clouds that count as clear/i).selectOption('40');
    await expect.poll(() => asked).toContain('40');
    await page.reload();
    await expect(page.getByRole('region', { name: /ten years of clear nights/i }).getByLabel(/clouds that count as clear/i)).toHaveValue('40');
  });

  test('says how far the archive got while it is still being fetched', async ({ page }) => {
    await mockAllRoutes(page);
    await page.route('**/api/forecast/climate**', r => r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ok({ ...buildClimateMock(), yearsWithData: 0, weeks: buildClimateMock().weeks.map(w => ({ ...w, clearProbability: null })), months: buildClimateMock().months.map(m => ({ ...m, clearNightsMean: null })), loading: { done: 3, total: 10 } })),
    }));
    await page.goto('/forecast');
    await page.getByRole('tab', { name: 'My site' }).click();
    await expect(page.getByText(/fetching the weather archive: 3 of 10 years/i)).toBeVisible();
  });

  test('an object page gives its best weeks under a clear sky', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/object/M42');
    await expect(page.getByText('Best weeks, with the weather').first()).toBeVisible();
    await expect(page.getByText(/412 h a year/).first()).toBeVisible();
    const bars = page.getByRole('list', { name: /clear hours a night above the minimum altitude/i }).first();
    await expect(bars.getByRole('listitem')).toHaveCount(52);
  });
});
