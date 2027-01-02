/** Saving a new thing sends one request, however many times the button is pressed before the answer comes. */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { json, MOCK, mockAdminAuth, mockAllRoutes, ok } from './fixtures/mocks';

/** Answers POSTs to `pattern` only once `release` is called, and counts them. */
async function heldPost(page: Page, pattern: RegExp, answer: unknown, list: unknown = []) {
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const state = { posts: 0, status: 200 };
  await page.route(pattern, async route => {
    if (route.request().method() !== 'POST') return route.fulfill(json(ok(list)));
    state.posts++;
    await gate;
    await route.fulfill(state.status === 200
      ? json(ok(answer))
      : json({ success: false, error: { code: 'BROKEN', message: 'The disk is full' } }, state.status));
  });
  return { state, release: () => release() };
}

test.use({ actionTimeout: 8_000 });

/** Two presses with nothing drawn between them, as a double click or a held Enter key gives on a busy computer. */
const pressTwice = (button: Locator) => button.evaluate((el: HTMLElement) => { el.click(); el.click(); });

const ALBUM = { id: 'a1', title: 'Winter', description: '', coverImageId: null, createdAt: 1, updatedAt: 1, imageIds: [], images: [] };

test('a double press makes one album, and the dialog cannot be left while it is being made', async ({ page }) => {
  await mockAllRoutes(page);
  await mockAdminAuth(page);
  const { state, release } = await heldPost(page, /\/api\/albums$/, ALBUM);
  await page.goto('/library/albums');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New album' }).click();
  const dialog = page.getByRole('dialog', { name: 'New album' });
  await dialog.getByRole('textbox').fill('Winter');
  await pressTwice(dialog.getByRole('button', { name: 'Create' }));

  // Leaving now would not stop the album: it was made anyway and then opened over whatever came next.
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  expect(state.posts).toBe(1);
  release();
  await expect(dialog).toHaveCount(0);
  expect(state.posts).toBe(1);
});

test('an album that could not be made says so and can be tried again', async ({ page }) => {
  await mockAllRoutes(page);
  await mockAdminAuth(page);
  const { state, release } = await heldPost(page, /\/api\/albums$/, ALBUM);
  state.status = 500;
  await page.goto('/library/albums');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'New album' }).click();
  const dialog = page.getByRole('dialog', { name: 'New album' });
  await dialog.getByRole('textbox').fill('Winter');
  await dialog.getByRole('button', { name: 'Create' }).click();
  release();
  await expect(dialog.getByRole('alert')).toContainText('The disk is full');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeEnabled();

  state.status = 200;
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.posts).toBe(2);
});

test('a double press logs one event', async ({ page }) => {
  await mockAllRoutes(page);
  await mockAdminAuth(page);
  const { state, release } = await heldPost(page, /^https?:\/\/[^/]+\/api\/journal/, { id: 'e1', night: '2026-12-20', kind: 'observation', body: 'Clear', title: '', at: null, objectId: null });
  await page.goto('/logbook');
  await page.getByRole('textbox', { name: 'What happened' }).fill('Clear');
  await pressTwice(page.getByRole('button', { name: 'Log it' }));
  await expect.poll(() => state.posts).toBeGreaterThan(0);
  release();
  await expect(page.getByRole('textbox', { name: 'What happened' })).toHaveValue('');
  expect(state.posts).toBe(1);
});

test('a double press adds one observing site', async ({ page }) => {
  await mockAllRoutes(page);
  await mockAdminAuth(page);
  const sites = [MOCK.sites[0], { ...MOCK.sites[0], id: 'site-2', name: 'Roof', isDefault: false, sortOrder: 1 }];
  const { state, release } = await heldPost(page, /\/api\/sites$/, { ...MOCK.sites[0], id: 'site-3' }, sites);
  await page.goto('/forecast');
  await page.getByRole('button', { name: /Switch observing site/ }).click();
  await page.getByRole('menuitem', { name: 'Add location' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add observing site' });
  await pressTwice(dialog.getByRole('button', { name: 'Add site' }));
  await expect.poll(() => state.posts).toBeGreaterThan(0);
  release();
  await expect(dialog).toHaveCount(0);
  expect(state.posts).toBe(1);
});
