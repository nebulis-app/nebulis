import { expect, type Page } from '@playwright/test';
import { ok } from './mocks';

const json = (data: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(data),
});

/** A fresh install: no admin yet, so the app opens the setup wizard. Call after `mockAllRoutes`. */
export async function mockFreshInstall(page: Page) {
  await page.route('**/api/auth/status', r => r.fulfill(json(ok({ hasUsers: false, requiresSetup: true }))));
  await page.route('**/api/auth/register', r =>
    r.fulfill(json(ok({ token: 'test-token', expiresIn: '30d', user: { id: 'u1', username: 'brent', role: 'admin' } }))),
  );
}

/** Step 1: fill the account form and create it. Lands on the storage step. */
export async function createAccount(page: Page) {
  await page.getByLabel('Username').fill('brent');
  await page.getByLabel('Password', { exact: true }).fill('secret99');
  await page.getByLabel('Confirm password').fill('secret99');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Where should your library live?')).toBeVisible();
}

/** Account, then past the storage step and the (skipped) location step. Lands on the telescope step. */
export async function reachTelescopeStep(page: Page) {
  await createAccount(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Where do you observe from?' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await expect(page.getByRole('heading', { name: 'Connect your telescope' })).toBeVisible();
}

/** Pick the first telescope model and give it an address, which enables Continue. */
export async function fillTelescope(page: Page, address = '192.168.1.50') {
  await page.getByLabel('Telescope type').selectOption({ index: 1 });
  await page.getByLabel('Hostname or IP address').fill(address);
}
