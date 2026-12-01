import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, MOCK, json, ok } from './fixtures/mocks';

/** Uploading a processed image to a Processing object offers "Mark as processed". Nothing changes unless it is chosen. */
const record = { id: 'p1', objectId: 'M42', date: null, filename: 'final.jpg', originalName: 'final.jpg', title: '', notes: '', size: 3, mimeType: 'image/jpeg', uploadedAt: '2024-03-16T00:00:00Z', path: 'M42/processed/final.jpg', url: '/api/library/processed-images/p1', renderable: true };

async function setUp(page: Page, status: 'processing' | 'unprocessed') {
  await mockAllRoutes(page);
  const saved: unknown[] = [];
  let current: string = status;
  await page.route('**/api/library/objects', r =>
    r.fulfill(json(ok(MOCK.objects.map(o => (o.id === 'M42' ? { ...o, processingStatus: current } : o))))));
  await page.route('**/api/library/objects/M42/processed-images', r =>
    r.fulfill(json(ok(r.request().method() === 'POST' ? record : []))));
  await page.route('**/api/library/objects/M42/processing-status', async r => {
    const body = r.request().postDataJSON() as { status: string };
    saved.push(body);
    current = body.status;
    await r.fulfill(json(ok({ objectId: 'M42', processingStatus: body.status })));
  });
  await page.goto('/object/M42');
  return saved;
}

async function upload(page: Page) {
  // The Processed section starts closed while it is empty.
  const toggle = page.locator('button[aria-expanded]').filter({ hasText: /processed images/i }).first();
  await toggle.waitFor();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  const input = page.locator('input[type="file"][accept*=".xisf" i]').first();
  await input.waitFor({ state: 'attached' });
  const sent = page.waitForResponse(r => r.url().endsWith('/objects/M42/processed-images') && r.request().method() === 'POST');
  await input.setInputFiles({ name: 'final.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('jpg') });
  await sent;
}

const offer = (page: Page) => page.getByRole('status').filter({ hasText: 'Processed image added' });

test('offers to mark a Processing object processed, and does it only when chosen', async ({ page }) => {
  const saved = await setUp(page, 'processing');
  await upload(page);
  await expect(offer(page)).toContainText('Is the object finished?');
  expect(saved).toEqual([]);
  // Icon buttons keep the design reference's 36-40px hit area.
  const dismiss = await offer(page).getByRole('button', { name: 'Dismiss' }).boundingBox();
  expect(Math.min(dismiss!.width, dismiss!.height)).toBeGreaterThanOrEqual(36);
  await offer(page).getByRole('button', { name: 'Mark as processed' }).click();
  await expect(offer(page)).toHaveCount(0);
  expect(saved).toEqual([{ status: 'processed' }]);
});

test('dismissing leaves the status alone, and the next upload does not ask again', async ({ page }) => {
  const saved = await setUp(page, 'processing');
  await upload(page);
  await offer(page).getByRole('button', { name: 'Dismiss' }).click();
  await upload(page);
  await page.waitForTimeout(500);
  await expect(offer(page)).toHaveCount(0);
  expect(saved).toEqual([]);
});

test('does not ask for an object that is not Processing', async ({ page }) => {
  await setUp(page, 'unprocessed');
  await upload(page);
  await page.waitForTimeout(500);
  await expect(offer(page)).toHaveCount(0);
});
