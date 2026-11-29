import { test, expect } from '@playwright/test';
import { mockAllRoutes } from './fixtures/mocks';

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const ok = (data: unknown) => ({ ok: true, data });
const EMPTY_MEDIA = {
  counts: { all: 0, processed: 0, telescope: 0, nights: 0, sub: 0, project: 0, video: 0 },
  facets: { telescopes: [], filters: [], nights: [], formats: [] },
  groups: [], items: [], total: 0, nextOffset: null,
};

// A deleted object that the catalog knows (NGC869 resolves through /api/catalog) is in the trash and no longer
// in the library. Its page used to be the ordinary catalog page, with nothing to restore it from.
test.describe('a deleted catalog object', () => {
  let restored: string[];

  test.beforeEach(async ({ page }) => {
    restored = [];
    await mockAllRoutes(page);
    await page.route('**/api/library/objects/NGC869/**', r => r.fulfill(json(ok([]))));
    await page.route('**/api/library/objects/NGC869/media**', r => r.fulfill(json(ok(EMPTY_MEDIA))));
    await page.route('**/api/library/objects/NGC869/restore', r => {
      restored.push(r.request().method());
      return r.fulfill(json(ok({ restored: true, objectId: 'NGC869' })));
    });
    await page.route('**/api/library/objects/deleted', r => r.fulfill(json(ok([
      { objectId: 'NGC869', folderName: 'C14', objectName: 'Double Cluster (h Per)', deletedAt: '2026-11-29T11:12:51.851Z' },
    ]))));
  });

  for (const view of ['media', 'nights'] as const) {
    test(`says it was deleted and restores it, in the ${view} layout`, async ({ page }) => {
      await page.goto(`/object/NGC869?view=${view}`);
      const panel = page.locator('[data-object-deleted]');
      await expect(panel).toContainText('Double Cluster (h Per) was deleted');
      await expect(panel).toContainText('blocked from re-syncing');
      await panel.getByRole('button', { name: 'Restore' }).click();
      await expect.poll(() => restored).toEqual(['POST']);
    });
  }

  test('a catalog object that is not in the trash shows no deleted panel', async ({ page }) => {
    await page.route('**/api/library/objects/deleted', r => r.fulfill(json(ok([]))));
    await page.goto('/object/NGC869');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('[data-object-deleted]')).toHaveCount(0);
  });
});
