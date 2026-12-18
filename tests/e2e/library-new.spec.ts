import { test, expect } from '@playwright/test';
import { mockAllRoutes, MOCK, ok } from './fixtures/mocks';

/** A night N days before today, as the server writes it (local YYYY-MM-DD). */
function nightDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test.describe('New objects in the library', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    const objects = MOCK.objects.map((o, i) => ({ ...o, firstSessionDate: i === 0 ? nightDaysAgo(1) : nightDaysAgo(90) }));
    await page.route('**/api/library/objects', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(objects)) }));
  });

  test('marks the object started last night, and the New filter lists only it', async ({ page }) => {
    await page.goto('/library');
    const first = MOCK.objects[0].name;
    await expect(page.getByText(first)).toBeVisible();
    // The pill on the card; the filter pill is not open yet, so this is the only "New" label.
    const pill = page.getByText('New', { exact: true });
    await expect(pill).toHaveCount(1);
    await expect(pill).toHaveText('New');
    await pill.hover();
    await expect(page.getByRole('tooltip')).toContainText(/^First night /);

    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    const button = page.getByRole('button', { name: /^New\s*1$/ });
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(first)).toBeVisible();
    await expect(page.getByText(MOCK.objects[1].name)).toHaveCount(0);
  });

  test('shows no badge and no filter when the setting is 0', async ({ page }) => {
    await page.route('**/api/settings', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ ...MOCK.settings, libraryNewDays: 0 })) }));
    await page.goto('/library');
    await expect(page.getByText(MOCK.objects[0].name)).toBeVisible();
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await expect(page.getByRole('button', { name: /^New(\s*\d+)?$/ })).toHaveCount(0);
    await expect(page.getByText('New', { exact: true })).toHaveCount(0);
  });
});
