import { test, expect } from '@playwright/test';
import { json, mockAdminAuth, mockAllRoutes, mockViewerAuth, MOCK, ok } from './fixtures/mocks';

test('an empty library shows the first import, then says it is done', async ({ page }) => {
  await mockAllRoutes(page);
  let running = true;
  await page.route('**/api/library/import/status', r => r.fulfill(json(ok(running ? MOCK.importRunning : MOCK.importStatus))));
  await page.route(/\/api\/library\/objects(\?.*)?$/, r => (running ? r.fulfill(json(ok([]))) : r.fallback()));
  await page.goto('/library');
  await expect(page.getByText('Copying your pictures from Seestar S50')).toBeVisible();
  await expect(page.getByText('1 of 3 objects · M42')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: /Copying/ })).toHaveAttribute('aria-valuenow', '40');
  await expect(page.getByText('Your library is empty')).toHaveCount(0);
  await expect(page.getByText('Nothing here yet', { exact: false })).toHaveCount(0);

  running = false;
  await expect(page.getByText('Done. Your pictures are in the library.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Orion Nebula').first()).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByText('Done. Your pictures are in the library.')).toHaveCount(0);
});

const FITS = {
  name: 'Stacked_20_M42.fit', size: 1000, type: 'fits', fileType: 'stacked', path: 'M42/Stacked_20_M42.fit',
  exposure: '10.0s', filter: 'IRCUT', timestamp: '20240315-224100', date: '2024-03-15', frameCount: 20,
  isThumbnail: false, previewable: false, downloadUrl: '/api/library/file?path=M42/Stacked_20_M42.fit',
};

for (const admin of [true, false]) {
  test(`a night's FITS stack ${admin ? 'opens in Process' : 'has no Process for a viewer'}`, async ({ page }) => {
    await mockAllRoutes(page);
    await (admin ? mockAdminAuth : mockViewerAuth)(page);
    const detail = json(ok({ ...MOCK.observationDetail, files: [FITS], stackedCount: 1, fitsCount: 1, subFrameCount: 0, processedCount: 0 }));
    await page.route('**/api/observations/**', r => r.fulfill(detail));
    await page.route('**/api/library/observations/**', r => r.fulfill(detail));
    await page.route('**/sessions/*/processed-images', r => r.fulfill(json(ok([]))));
    let sent: unknown = null;
    await page.route('**/api/image-edits/from-file', r => { sent = r.request().postDataJSON(); return r.fulfill(json(ok({ imageId: 'abc' }))); });
    await page.goto('/observations/M42/2024-03-15?tab=files');
    const tab = page.getByRole('tab', { name: /Files|Images|Pictures/ }).first();
    if (await tab.count()) await tab.click();
    const process = page.getByRole('link', { name: 'Process', exact: true });
    if (!admin) {
      await expect(page.getByText('Orion Nebula').first()).toBeVisible();
      await expect(process).toHaveCount(0);
      return;
    }
    await process.first().focus();
    await process.first().click();
    await expect(page).toHaveURL(/\/edit\/abc$/);
    expect(sent).toEqual({ path: FITS.path });
  });
}
