import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { mockAllRoutes, mockAdminAuth, MOCK, ok } from './fixtures/mocks';

/** A still picture on the observation page has the object page viewer's header: heart, menu and Details. */

const JPG = {
  name: 'Stacked_M42.jpg', size: 1000, type: 'image', fileType: 'stacked', path: 'M42/Stacked_M42.jpg',
  exposure: '10.0s', filter: 'IRCUT',
  // Taken after midnight: its calendar day is the one after the observing night.
  timestamp: '2024-03-16T00:30:00', date: '2024-03-16', frameCount: 120,
  isThumbnail: false, previewable: true,
  downloadUrl: '/api/library/file?path=M42/Stacked_M42.jpg',
  thumbUrl: '/api/library/file/thumbnail?path=M42%2FStacked_M42.jpg',
};
const PROCESSED = {
  id: 'p1', objectId: 'M42', date: '2024-03-15', originalName: 'Stacked_M42.jpg', title: 'Stacked_M42', notes: '',
  size: 1000, uploadedAt: '2024-03-16T10:00:00Z', path: 'M42/processed/Stacked_M42.jpg',
  url: '/api/library/file?path=M42/processed/Stacked_M42.jpg',
};

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function openViewer(page: Page) {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  const bytes = await sharp({ create: { width: 600, height: 900, channels: 3, background: '#112244' } }).jpeg().toBuffer();
  await page.route('**/api/library/file?path=**', r => r.fulfill({ status: 200, contentType: 'image/jpeg', body: bytes }));
  await page.route('**/api/library/file/thumbnail**', r => r.fulfill({ status: 200, contentType: 'image/jpeg', body: bytes }));

  let marked = false;
  const detail = () => json(ok({ ...MOCK.observationDetail, files: marked ? [] : [JPG], stackedCount: marked ? 0 : 1, fitsCount: 0, subFrameCount: 0, processedCount: marked ? 1 : 0 }));
  await page.route('**/api/observations/**', r => r.fulfill(detail()));
  await page.route('**/api/library/observations/**', r => r.fulfill(detail()));
  await page.route('**/sessions/*/processed-images', r => r.fulfill(json(ok(marked ? [PROCESSED] : []))));
  await page.route('**/sessions/*/processed-images/from-file', r => {
    marked = true;
    return r.fulfill(json(ok({ id: 'p1', movedOriginal: true })));
  });

  await page.goto('/observations/M42/2024-03-15');
  await page.getByRole('img', { name: 'Orion Nebula' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('Observation viewer, still picture', () => {
  test('is titled with the object and the observing night', async ({ page }) => {
    const dialog = await openViewer(page);
    await expect(dialog.getByRole('link', { name: 'Orion Nebula' })).toBeVisible();
    await expect(dialog.getByText('Mar 15, 2024')).toBeVisible();
    await dialog.getByRole('button', { name: 'Details' }).click();
    await expect(dialog.getByText('March 15, 2024')).toBeVisible();
  });

  test('the heart and the L key favorite the picture by its library path', async ({ page }) => {
    const dialog = await openViewer(page);
    const sent: string[] = [];
    page.on('request', r => { if (r.method() !== 'GET' && /favorite/i.test(r.url())) sent.push(r.postData() ?? r.url()); });
    await dialog.getByRole('button', { name: 'Add to favorites' }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toContain('M42/Stacked_M42.jpg');
    await page.keyboard.press('l');
    await expect.poll(() => sent.length).toBe(2);
  });

  test('Mark as processed asks first, then follows the picture into the processed set', async ({ page }) => {
    const dialog = await openViewer(page);
    await dialog.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Mark as processed' }).click();
    await page.getByRole('dialog').last().getByRole('button', { name: /Mark as processed/i }).click();
    await expect(page.getByRole('dialog').getByText('Processed', { exact: true })).toBeVisible();
  });
});
