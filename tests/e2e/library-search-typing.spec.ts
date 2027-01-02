import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes } from './fixtures/mocks';

/** The Library search box writes `?q=` after a pause, and follows the URL when something else changes it. */
const box = (page: Page) => page.getByRole('textbox', { name: /search/i });
const query = (page: Page) => new URL(page.url()).searchParams.get('q');

test.describe('Library search box', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  test('keeps every letter typed at full speed', async ({ page }) => {
    await page.goto('/library');
    await expect(page.getByText('Orion Nebula')).toBeVisible();
    // A slow machine renders late, which is what dropped letters.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    await box(page).pressSequentially('california nebula');
    await expect(box(page)).toHaveValue('california nebula');
    await expect.poll(() => query(page)).toBe('california nebula');
  });

  test('keeps the other filters in the URL', async ({ page }) => {
    await page.goto('/library?sort=name&cols=3');
    await box(page).pressSequentially('orion');
    await expect.poll(() => query(page)).toBe('orion');
    expect(new URL(page.url()).searchParams.get('sort')).toBe('name');
    expect(new URL(page.url()).searchParams.get('cols')).toBe('3');
  });

  test('keeps typed letters when a filter is clicked before they reach the URL', async ({ page }) => {
    await page.goto('/library');
    await expect(page.getByText('Orion Nebula')).toBeVisible();
    await box(page).pressSequentially('orion');
    await page.getByRole('button', { name: /^favorites/i }).click();
    await expect.poll(() => query(page)).toBe('orion');
    expect(new URL(page.url()).searchParams.get('filter')).toBe('favorites');
    await expect(box(page)).toHaveValue('orion');
  });

  test('shows the search of a link, and follows Back and Forward', async ({ page }) => {
    await page.goto('/library?q=orion');
    await expect(box(page)).toHaveValue('orion');
    await page.getByRole('link', { name: /Orion Nebula/ }).click();
    await expect(page).toHaveURL(/\/object\//);
    await page.goBack();
    await expect(box(page)).toHaveValue('orion');
    await page.goForward();
    await page.goBack();
    await expect(box(page)).toHaveValue('orion');
  });

  test('Clear filters empties the box and no late write brings the search back', async ({ page }) => {
    await page.goto('/library?q=zzzz');
    await expect(box(page)).toHaveValue('zzzz');
    await box(page).press('End');
    await box(page).pressSequentially('y');
    await page.getByRole('button', { name: /clear (filters|all)/i }).first().click();
    await expect(box(page)).toHaveValue('');
    await page.waitForTimeout(600);
    expect(query(page)).toBeNull();
    await expect(box(page)).toHaveValue('');
  });
});
