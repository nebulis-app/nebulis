import { test, expect } from '@playwright/test';
import { mockAllRoutes } from './fixtures/mocks';

test.describe('Observations tabs', () => {
  test('Retrospective is a tab beside Nights, and Observations stays lit in the bar', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/observations');

    const views = page.getByRole('navigation', { name: 'Observation views' });
    await expect(views.getByRole('link')).toHaveText(['Nights', 'Retrospective']);
    await expect(views.getByRole('link', { name: 'Nights' })).toHaveAttribute('aria-current', 'page');

    await views.getByRole('link', { name: 'Retrospective' }).click();
    await expect(page).toHaveURL(/\/season$/);
    await expect(views.getByRole('link', { name: 'Retrospective' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Observations');
    await expect(page.getByRole('heading', { level: 2, name: /in Review$/ })).toBeVisible();
    await expect(page.locator('nav.app-nav').getByRole('link', { name: 'Observations', exact: true })).toHaveAttribute('aria-current', 'page');

    await views.getByRole('link', { name: 'Nights' }).click();
    await expect(page).toHaveURL(/\/observations$/);
  });
});
