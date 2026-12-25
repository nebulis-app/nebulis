import { test, expect } from '@playwright/test';
import { mockAllRoutes, MOCK, ok } from './fixtures/mocks';

test.describe('Comet and mosaic names in the library', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    const [base] = MOCK.objects;
    const objects = [
      { ...base, id: 'C2025R3PANSTARRS', catalogId: 'C2025R3PANSTARRS', folderName: 'C2025R3PANSTARRS', name: 'C/2025 R3 (PANSTARRS)', type: 'Comet' },
      { ...base, id: 'Skymosaic_mosaic', catalogId: 'Skymosaic', folderName: 'Skymosaic_mosaic', name: 'Skymosaic', type: 'Unknown' },
      MOCK.objects[1],
    ];
    await page.route('**/api/library/objects', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(objects)) }));
  });

  test('shows the title once, a Mosaic badge, and finds the comet by its folder spelling', async ({ page }) => {
    await page.goto('/library');
    await expect(page.getByText('C/2025 R3 (PANSTARRS)', { exact: true })).toBeVisible();
    await expect(page.getByText('C2025R3PANSTARRS')).toHaveCount(0);
    await expect(page.getByText('Skymosaic', { exact: true })).toBeVisible();
    await expect(page.getByText('Skymosaic_mosaic')).toHaveCount(0);
    await expect(page.getByText('Mosaic', { exact: true })).toHaveCount(1);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

    await page.goto('/library?q=C2025R3PANSTARRS');
    const search = page.getByRole('main').getByRole('textbox').first();
    await search.fill('C2025R3PANSTARRS');
    await expect(page.getByText('C/2025 R3 (PANSTARRS)', { exact: true })).toBeVisible();
    await expect(page.getByText('Skymosaic', { exact: true })).toHaveCount(0);
  });
});
