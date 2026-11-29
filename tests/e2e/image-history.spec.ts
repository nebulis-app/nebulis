import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { mockAllRoutes, mockAdminAuth, MOCK, json, ok } from './fixtures/mocks';

/**
 * The viewer's History item: what every in-place overwrite kept, reachable from the
 * more menu only when the picture actually has versions. These pin the journey —
 * the menu item appears for a picture with history and not for one without, the
 * panel lists the versions with the Original marked and restorable, and Restore
 * talks to the server, refreshes the history, and moves the picture on screen.
 */

const picture = async () =>
  sharp({ create: { width: 320, height: 200, channels: 3, background: { r: 90, g: 90, b: 90 } } }).jpeg().toBuffer();

/** A media page whose one telescope picture has (or has not) version history. */
async function openViewer(page: Page, hasHistory: boolean) {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  const bytes = await picture();
  await page.route('**/api/library/file?path=**', r =>
    r.fulfill({ status: 200, contentType: 'image/jpeg', body: bytes }));
  await page.route('**/api/library/file/thumbnail**', r =>
    r.fulfill({ status: 200, contentType: 'image/jpeg', body: bytes }));

  const file = {
    name: 'Stacked_M42.jpg', size: 1000, type: 'image', fileType: 'stacked', path: 'M42/Stacked_M42.jpg',
    exposure: null, filter: null, timestamp: null, date: '2024-03-15', frameCount: 60, isThumbnail: false,
    previewable: true, downloadUrl: '/api/library/file?path=M42/Stacked_M42.jpg', hasHistory,
  };
  // Mutable on purpose: the restore test rewrites the item's URL stamp to prove the
  // refetched list moves the picture on screen.
  const media = {
    counts: { all: 1, processed: 0, telescope: 1, nights: 1, sub: 0, project: 0, video: 0 },
    facets: { telescopes: [], filters: [], nights: [{ date: '2024-03-15', count: 1 }], formats: [] },
    groups: [{ key: '2024-03-15', label: '2024-03-15', date: '2024-03-15', telescope: null, count: 1, subCount: 0, frames: 60, exposure: null, integrationSec: null, pinned: false }],
    items: [{
      id: 'f1', kind: 'telescope', objectId: 'M42', name: 'Stacked_M42.jpg', date: '2024-03-15', telescope: null,
      exposure: null, filter: null, frameCount: 60, format: 'JPG', size: 1000, capturedAt: null, isFavorite: false,
      previewable: true, path: 'M42/Stacked_M42.jpg', thumbUrl: null, previewUrl: null,
      downloadUrl: file.downloadUrl, isImage: true, isFits: false, hasHistory, groupKey: '2024-03-15', file,
    }],
    total: 1, nextOffset: null,
  };
  await page.route('**/api/library/objects/*/media**', r => r.fulfill(json(ok(media))));
  await page.goto('/object/M42?view=media');
  await page.getByRole('button', { name: 'Telescope image, Mar 15, 2024' }).click();
  // The page's own toolbar has a More actions too; the viewer is the open dialog.
  const viewer = page.getByRole('dialog');
  await expect(viewer).toBeVisible();
  return { viewer, media };
}

const VERSIONS = {
  versions: [
    { id: 'ver_1000_state', createdAt: '2026-11-26T21:04:00.000Z', bytes: 12345, mimeType: 'image/jpeg', isOriginal: false, isCurrent: false },
    { id: 'ver_900_original', createdAt: '2026-11-20T22:00:00.000Z', bytes: 23456, mimeType: 'image/jpeg', isOriginal: true, isCurrent: false },
  ],
};

test.describe('The viewer History item', () => {
  test('lists the versions, restores the original, and moves the picture on screen', async ({ page }) => {
    const { viewer, media } = await openViewer(page, true);
    const bytes = await picture();
    let restoreCalls = 0;
    await page.route('**/api/library/image-history?**', r =>
      r.fulfill(json(ok(VERSIONS))));
    await page.route('**/api/library/image-history/*/file', r =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: bytes }));
    await page.route('**/api/library/image-history/*/thumbnail', r =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: bytes }));
    await page.route('**/api/library/image-history/*/restore', r => {
      restoreCalls++;
      // The server would hand back a refetched list whose URL stamps moved.
      media.items[0].downloadUrl = '/api/library/file?path=M42/Stacked_M42.jpg&v=2';
      media.items[0].file.downloadUrl = media.items[0].downloadUrl;
      r.fulfill(json(ok({ restored: true, bytes: 23456 })));
    });

    await viewer.getByRole('button', { name: 'More actions' }).click();
    await viewer.getByRole('menuitem', { name: 'History' }).click();

    const panel = page.getByRole('dialog').filter({ hasText: 'Earlier versions' });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Original');
    await expect(panel).toContainText('Earlier version');

    // Both rows restore, the original included: the web app has no other revert path.
    await expect(panel.getByRole('button', { name: 'Restore' })).toHaveCount(2);
    await expect(panel.getByRole('link', { name: 'Download this version' })).toHaveCount(2);
    // Only the untouched original carries no delete.
    await expect(panel.getByRole('button', { name: 'Delete this version' })).toHaveCount(1);

    // The displayed picture follows the refetched list: its URL stamp moves after the
    // restore, which is how the client never shows the old pixels at the old address.
    const displayed = page.getByRole('dialog').first().locator('img[src*="file?path="]');
    const srcBefore = await displayed.getAttribute('src');
    await panel.getByRole('button', { name: 'Restore' }).first().click();
    await expect.poll(() => restoreCalls).toBe(1);
    await expect.poll(() => displayed.getAttribute('src')).not.toBe(srcBefore);
  });

  test('offers no Restore for the version that is already on screen', async ({ page }) => {
    const { viewer } = await openViewer(page, true);
    let restored = false;
    await page.route('**/api/library/image-history?**', r => r.fulfill(json(ok({
      versions: VERSIONS.versions.map(v => ({ ...v, isCurrent: restored && v.isOriginal })),
    }))));
    await page.route('**/api/library/image-history/*/restore', r => {
      restored = true;
      r.fulfill(json(ok({ restored: true, bytes: 23456 })));
    });

    await viewer.getByRole('button', { name: 'More actions' }).click();
    await viewer.getByRole('menuitem', { name: 'History' }).click();
    const panel = page.getByRole('dialog').filter({ hasText: 'Earlier versions' });
    await expect(panel.getByRole('button', { name: 'Restore' })).toHaveCount(2);

    // The Original is the second row: after restoring it, only the other row can be restored.
    await panel.getByRole('button', { name: 'Restore' }).nth(1).click();
    await expect(panel.getByText('Current', { exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Restore' })).toHaveCount(1);
  });

  test('is absent from the menu when the picture has no versions', async ({ page }) => {
    const { viewer } = await openViewer(page, false);
    await page.route('**/api/library/image-history?**', r =>
      r.fulfill(json(ok({ versions: [] }))));

    await viewer.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'History' })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Download' })).toBeVisible();
  });
});

test.describe('The observation viewer History item', () => {
  test('is offered for a session picture with history', async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    const bytes = await picture();
    await page.route('**/api/library/file?path=**', r =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: bytes }));
    await page.route('**/api/library/file/thumbnail**', r =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: bytes }));
    await page.route('**/api/library/image-history?**', r =>
      r.fulfill(json(ok(VERSIONS))));
    await page.route('**/api/library/image-history/*/thumbnail', r =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: bytes }));

    const JPG = {
      name: 'Stacked_M42.jpg', size: 1000, type: 'image', fileType: 'stacked', path: 'M42/Stacked_M42.jpg',
      exposure: '10.0s', filter: 'IRCUT', timestamp: '2024-03-15T22:30:00', date: '2024-03-15', frameCount: 120,
      isThumbnail: false, previewable: true, hasHistory: true,
      downloadUrl: '/api/library/file?path=M42/Stacked_M42.jpg',
      thumbUrl: '/api/library/file/thumbnail?path=M42%2FStacked_M42.jpg',
    };
    const detail = JSON.stringify(ok({ ...MOCK.observationDetail, files: [JPG], stackedCount: 1, fitsCount: 0, subFrameCount: 0, processedCount: 0 }));
    await page.route('**/api/observations/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: detail }));
    await page.route('**/api/library/observations/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: detail }));

    await page.goto('/observations/M42/2024-03-15');
    // The session's hero is this file; clicking it opens the gallery at it.
    await page.getByRole('img', { name: 'Orion Nebula' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // History is in the header's menu, as in the object page's viewer.
    await dialog.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'History' }).click();
    await expect(page.getByRole('dialog').filter({ hasText: 'Earlier versions' })).toBeVisible();
  });
});
