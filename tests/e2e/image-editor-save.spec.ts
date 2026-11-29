import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { mockAllRoutes, mockAdminAuth, json, ok } from './fixtures/mocks';

/**
 * The editor's save area: a picture that can be replaced in place saves once, and
 * the save keeps the picture's own name. There is no "Save as new version" any more
 * and no Title field for an overwrite, and the footer says where the earlier states
 * went instead of promising a duplicate copy.
 */

const sessionFile = {
  name: 'Stacked_M42.jpg', size: 1000, type: 'image', fileType: 'stacked', path: 'M42/Stacked_M42.jpg',
  exposure: null, filter: null, timestamp: null, date: '2024-03-15', frameCount: 60, isThumbnail: false,
  previewable: true, downloadUrl: '/api/library/file?path=M42/Stacked_M42.jpg', hasHistory: false,
};

const media = {
  counts: { all: 1, processed: 0, telescope: 1, nights: 1, sub: 0, project: 0, video: 0 },
  facets: { telescopes: [], filters: [], nights: [{ date: '2024-03-15', count: 1 }], formats: [] },
  groups: [{ key: '2024-03-15', label: '2024-03-15', date: '2024-03-15', telescope: null, count: 1, subCount: 0, frames: 60, exposure: null, integrationSec: null, pinned: false }],
  items: [{
    id: 'f1', kind: 'telescope', objectId: 'M42', name: 'Stacked_M42.jpg', date: '2024-03-15', telescope: null,
    exposure: null, filter: null, frameCount: 60, format: 'JPG', size: 1000, capturedAt: null, isFavorite: false,
    previewable: true, path: 'M42/Stacked_M42.jpg', thumbUrl: null, previewUrl: null,
    downloadUrl: sessionFile.downloadUrl, isImage: true, isFits: false, hasHistory: false, groupKey: '2024-03-15', file: sessionFile,
  }],
  total: 1, nextOffset: null,
};

async function openEditor(page: Page) {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  const picture = await sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 90, g: 90, b: 90 } } })
    .jpeg().toBuffer();
  await page.route('**/api/library/file?path=**', r =>
    r.fulfill({ status: 200, contentType: 'image/jpeg', body: picture }));
  await page.route('**/api/library/image-edit/preview**', r =>
    r.fulfill({ status: 200, contentType: 'image/jpeg', body: picture }));
  await page.route('**/api/library/objects/*/media**', r => r.fulfill(json(ok(media))));
  await page.goto('/object/M42?view=media');
  await page.getByRole('button', { name: 'Telescope image, Mar 15, 2024' }).click();
  await page.getByRole('button', { name: 'Edit image' }).click();
  await expect(page.getByText('Edit Image', { exact: true })).toBeVisible();
}

test.describe('The editor saves an overwrite-eligible picture', () => {
  test('with one Save, no copy button, no Title field, and a History footer', async ({ page }) => {
    await openEditor(page);

    const editor = page.locator('[data-image-editor]');
    await expect(editor.getByRole('button', { name: 'Save', exact: true })).toHaveCount(1);
    await expect(editor.getByRole('button', { name: /Save a copy/i })).toHaveCount(0);
    await expect(editor.getByRole('button', { name: /Save as new version/i })).toHaveCount(0);
    await expect(editor.getByLabel('Title')).toHaveCount(0);
    // The footer says where the earlier states went.
    await expect(editor.getByText('Its earlier states stay in History.')).toBeVisible();
    // The old default name never appears anywhere in the editor.
    await expect(editor.getByText(/\(edited\)/)).toHaveCount(0);
  });
});
