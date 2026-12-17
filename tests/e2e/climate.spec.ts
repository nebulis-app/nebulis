import { test, expect } from '@playwright/test';
import { mockAllRoutes, ok, buildClimateMock } from './fixtures/mocks';

test.describe('Ten years of clear nights', () => {
  test('the forecast page shows the site\'s clear nights by year and week', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/forecast');
    const card = page.getByRole('region', { name: /ten years of clear nights/i });
    await expect(card).toBeVisible();
    await expect(card.getByText(/about 164 clear nights a year here/i)).toBeVisible();
    await expect(card.getByText(/clearest stretch:/i)).toBeVisible();
    // Ten years plus the row for all of them, 52 weeks each.
    await expect(card.getByRole('button')).toHaveCount(11 * 52);
    await expect(card.getByText('2016', { exact: true })).toBeVisible();
    // A cell tells its week and year; a gap says so rather than reading as cloudy.
    await card.getByRole('button', { name: /2019 · no data/ }).first().hover();
    await expect(card.getByText(/2019 · no data/).first()).toBeVisible();
    // The row for all years is drawn too, not collapsed to nothing.
    const allRow = card.getByRole('button').last();
    await expect(allRow).toBeVisible();
    expect((await allRow.boundingBox())?.width ?? 0).toBeGreaterThan(4);
    await allRow.hover();
    await expect(card.getByText(/over 10 years/).first()).toBeVisible();
  });

  test('a stricter or looser cloud limit asks the server again and is remembered', async ({ page }) => {
    await mockAllRoutes(page);
    const asked: string[] = [];
    await page.route('**/api/forecast/climate**', r => {
      asked.push(new URL(r.request().url()).searchParams.get('maxCloudCover') ?? '');
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(buildClimateMock())) });
    });
    await page.goto('/forecast');
    const card = page.getByRole('region', { name: /ten years of clear nights/i });
    await expect(card.getByText(/clear nights a year/i)).toBeVisible();
    await card.getByLabel(/clear hour/i).selectOption('40');
    await expect.poll(() => asked).toContain('40');
    await page.reload();
    await expect(page.getByRole('region', { name: /ten years of clear nights/i }).getByLabel(/clear hour/i)).toHaveValue('40');
  });

  test('says how far the archive got while it is still being fetched', async ({ page }) => {
    await mockAllRoutes(page);
    await page.route('**/api/forecast/climate**', r => r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ok({ ...buildClimateMock(), yearsWithData: 0, weeks: buildClimateMock().weeks.map(w => ({ ...w, clearProbability: null })), loading: { done: 3, total: 10 } })),
    }));
    await page.goto('/forecast');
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
