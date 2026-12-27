import { test, expect, type Page } from '@playwright/test';
import { MOCK, mockAdminAuth, mockViewerAuth, mockAllRoutes, json, ok } from './fixtures/mocks';

/**
 * A processed file the viewer cannot open (an XISF) has a trash button on its tile, for an admin only. It asks first,
 * names the file, and deletes the record.
 */
const xisf = {
  id: 'processed:p1', kind: 'processed', objectId: MOCK.catalogEntry.id, recordId: 'p1', name: 'M31_final.xisf',
  date: '2026-11-02', telescope: null, exposure: null, filter: null, frameCount: null, format: 'XISF', size: 52_000_000,
  capturedAt: '2026-11-03T10:00:00Z', isFavorite: false, previewable: false, path: 'M31/processed/M31_final.xisf',
  thumbUrl: null, previewUrl: null, downloadUrl: '/api/library/processed-images/p1', isImage: false, isFits: false,
  hasHistory: false, groupKey: '2026-11-02',
  processed: { id: 'p1', objectId: MOCK.catalogEntry.id, originalName: 'M31_final.xisf', path: 'M31/processed/M31_final.xisf', url: '/api/library/processed-images/p1', size: 52_000_000, uploadedAt: '2026-11-03T10:00:00Z', date: '2026-11-02' },
};
const group = {
  key: '2026-11-02', label: '2026-11-02', date: '2026-11-02', telescope: null, count: 1, subCount: 0, frames: 0, exposure: null,
  integrationSec: null, integrationSource: null, pinned: false,
};

async function open(page: Page, theme: string, width: number, admin = true) {
  await mockAllRoutes(page);
  // After mockAllRoutes, which also answers /api/auth/me.
  await (admin ? mockAdminAuth(page) : mockViewerAuth(page));
  await page.addInitScript(t => localStorage.setItem('nebulis-theme', t), theme === 'dark' ? 'dark-neutral' : theme);
  let deleted = false;
  await page.route('**/api/library/objects/*/processed-images/p1', r => {
    if (r.request().method() !== 'DELETE') return r.fallback();
    deleted = true;
    return r.fulfill(json(ok({ deleted: true, id: 'p1' })));
  });
  await page.route('**/api/library/objects/*/media**', r => r.fulfill(json(ok({
    counts: { all: 1, sub: 0, stack: 0, processed: 1, video: 0, project: 0 }, nightCount: 1, facets: { telescopes: [], filters: [], nights: [], formats: [] },
    groups: [group], items: deleted ? [] : [xisf], total: deleted ? 0 : 1, nextOffset: null,
  }))));
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/object/${MOCK.catalogEntry.id}?view=media&tab=processed`);
}

const themes = ['dark', 'light', 'space', 'night'];

test.describe('Delete from a tile', () => {
  for (const theme of themes) {
    test(`an admin can delete an XISF from its tile (${theme})`, async ({ page }) => {
      await open(page, theme, 1280);
      const tile = page.getByRole('link', { name: /XISF|Processed/i }).first();
      await tile.hover();
      const button = page.getByRole('button', { name: 'Delete', exact: true }).first();
      await expect(button).toBeVisible();
      await expect(button).toHaveCSS('opacity', '1');
      await button.click();
      await expect(page.getByText('M31_final.xisf is deleted from the library. This cannot be undone.')).toBeVisible();
      const request = page.waitForRequest(r => r.method() === 'DELETE' && /processed-images\/p1/.test(r.url()));
      await page.getByRole('button', { name: 'Delete', exact: true }).last().click();
      await request;
    });
  }

  test('the phone layout keeps the button reachable', async ({ page }) => {
    await open(page, 'dark', 390);
    const tile = page.getByRole('link', { name: /XISF|Processed/i }).first();
    await tile.hover();
    const button = page.getByRole('button', { name: 'Delete', exact: true }).first();
    await expect(button).toBeVisible();
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  });

  test('a viewer does not get the button', async ({ page }) => {
    await open(page, 'dark', 1280, false);
    await page.getByRole('link', { name: /XISF|Processed/i }).first().hover();
    await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
  });
});
