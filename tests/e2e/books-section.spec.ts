import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, ok, json } from './fixtures/mocks';

// Books have their own section: in the navigation bar when switched on in Settings (off by default), and at /books (old /catalogs/books links land there).

const BOOK = {
  id: 'b1', title: 'My Messier', subtitle: null, introduction: null, coverObjectId: null, coverImageId: null,
  objectIds: ['M31', 'M42'], order: 'catalog', index: 'none', paper: 'a4', tone: 'light', parts: [],
  createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z',
};

async function mockBooks(page: Page, books: unknown[]) {
  await page.route('**/api/books', r => r.fulfill(json(ok(books))));
}

/** Books switched on in Settings → General: past its one-time default-hidden seed, with nothing hidden. */
async function turnBooksOn(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('nebulis-nav-books-default-seeded-v1', '1');
    localStorage.setItem('nebulis-nav-hidden', JSON.stringify([]));
  });
}

test.describe('Books section', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await page.setViewportSize({ width: 1900, height: 900 });
  });

  test('off by default, like Logbook, even with books', async ({ page }) => {
    await mockBooks(page, [BOOK]);
    await page.goto('/catalogs');
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Catalogs' }).first()).toBeVisible();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Books' })).toHaveCount(0);
  });

  test('switched on, Books is in the navigation bar even before the first book', async ({ page }) => {
    await mockBooks(page, []);
    await turnBooksOn(page);
    await page.goto('/');
    await page.getByRole('navigation').getByRole('link', { name: 'Books' }).first().click();
    await expect(page).toHaveURL(/\/books$/);
    await expect(page.getByRole('button', { name: 'New book' })).toBeVisible();
  });

  test('switched on, it lists the books', async ({ page }) => {
    await mockBooks(page, [BOOK]);
    await turnBooksOn(page);
    await page.goto('/');
    await page.getByRole('navigation').getByRole('link', { name: 'Books' }).first().click();
    await expect(page.getByRole('link', { name: 'My Messier' })).toBeVisible();
  });

  test('an old Catalogs link opens the Books section', async ({ page }) => {
    await mockBooks(page, [BOOK]);
    await page.goto('/catalogs/books');
    await expect(page).toHaveURL(/\/books$/);
    await expect(page.getByRole('link', { name: 'My Messier' })).toBeVisible();
  });
});
