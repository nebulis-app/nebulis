import { test, expect } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth } from './fixtures/mocks';

/** A save from the page of an object that was deleted elsewhere is refused, and the form keeps what was typed. */
test('the object page says which object it is about and keeps the form when refused', async ({ page }) => {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  let sent = '';
  await page.route('**/api/library/manual-observations', route => {
    sent = route.request().postData() ?? '';
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: { code: 'OBJECT_DELETED', message: 'server text' } }),
    });
  });
  await page.goto('/object/M42');
  await page.getByRole('button', { name: /add observation/i }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/notes/i).fill('Thin cloud after midnight');
  await dialog.getByRole('button', { name: /save observation/i }).click();

  await expect(dialog.getByText('This object was deleted, so nothing was saved.', { exact: false })).toBeVisible();
  await expect(dialog.getByLabel(/notes/i)).toHaveValue('Thin cloud after midnight');
  expect(sent).toMatch(/name="existingObjectId"\r\n\r\nM42\r\n/);
});
