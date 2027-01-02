import { test, expect, type Page } from '@playwright/test';
import { mockAdminAuth, mockAllRoutes, mockViewerAuth, json, ok } from './fixtures/mocks';

/** The cards beside an object's pictures on the All tab: projects, integration, the next good night and the facts. */
const project = (id: string, name: string, status: string, over: object = {}) => ({
  id, objectId: 'M42', objectName: 'Orion Nebula', name, status, finishedAt: null, includeNewNights: true, nights: ['2024-03-15'],
  frames: 10, exposureSec: 3000, subFrames: 0, subFrameSec: 0, unstackedNights: 0, goal: null, pictureUrl: null, updatedAt: '2026-12-01', ...over,
});
const filter = (name: string, exposureSec: number, goalSec: number | null) => ({ filter: name, frames: 40, exposureSec, goalSec, nights: [] });

async function open(page: Page, width: number, viewer = false) {
  await mockAllRoutes(page);
  await (viewer ? mockViewerAuth(page) : mockAdminAuth(page));
  await page.route(/\/api(\/v1)?\/projects(\?|$)/, r => r.fulfill(json(ok({ projects: [
    project('a', 'Finished one', 'finished'),
    project('b', 'A wide field with a very long name that cannot fit', 'collecting', { goal: { goalSec: 36000, doneSec: 21000, leftSec: 15000 } }),
    project('c', 'Planned one', 'planning'),
    project('d', 'Winter', 'ready'),
  ] }))));
  await page.route('**/api/library/objects/M42/integration/filters*', r => r.fulfill(json(ok({
    objectId: 'M42', totalFrames: 200, totalExposureSec: 60000, unreadableFrames: 0,
    filters: [filter('Ha', 22800, 28800), filter('OIII', 10800, 10800), filter('SII', 9000, 28800), filter('LP', 13000, null), filter('L', 4400, null)],
  }))));
  await page.route('**/api/library/objects/M42/integration/snr*', r => r.fulfill(json(ok({
    objectId: 'M42', goal: 100, filters: [{ filter: 'Ha', snr: 42, goal: 100, frames: 40, measuredFrames: 40, perHour: 100, hoursLeft: 3 }],
  }))));
  await page.setViewportSize({ width, height: 1000 });
  await page.goto('/object/M42?view=media&tab=all');
}
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

test('projects show what needs you first, three at a time, and open from the whole row', async ({ page }) => {
  await open(page, 1457);
  const rows = card(page, 'Projects').getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('WinterReady to stack');
  await expect(rows.nth(1)).toContainText('Collecting · 4h 10m left');
  await card(page, 'Projects').getByRole('button', { name: 'Show all 4 projects' }).click();
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(3)).toContainText('Finished one');
  await rows.nth(0).getByRole('link').click();
  await expect(page).toHaveURL(/\/projects\/d$/);
});

test('integration measures each filter against its goal, and goals are set in a dialog', async ({ page }) => {
  await open(page, 1457);
  const integration = card(page, 'Integration');
  await expect(integration.getByRole('listitem')).toHaveCount(4);
  await expect(integration.getByRole('listitem').first()).toContainText('6h 20m of 8h');
  await expect(integration.getByRole('listitem').first()).toContainText('42');
  await expect(integration.getByRole('progressbar', { name: 'OIII' })).toHaveAttribute('aria-valuenow', '100');
  await integration.getByRole('button', { name: 'Goals' }).click();
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Goal in hours for Ha' })).toHaveValue('8');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the season chart is on All only, and the rest of the facts open in a dialog', async ({ page }) => {
  await open(page, 1457);
  await expect(page.getByText('Season, with the weather')).toBeVisible();
  await card(page, 'Facts').getByRole('button', { name: 'More about this object' }).click();
  await expect(page.getByRole('dialog').getByText('05h 35m 17s')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: /^Nights/ }).click();
  await expect(page.getByText('Season, with the weather')).toHaveCount(0);
});

test('on a phone each card is one line that opens in place and stays on the screen', async ({ page }) => {
  await open(page, 390);
  const line = card(page, 'Projects').getByRole('button', { name: /^Projects/ });
  await expect(line).toHaveText('Projects4 · Ready to stack');
  await expect(card(page, 'Projects').getByRole('link').first()).toBeHidden();
  await line.click();
  await expect(card(page, 'Projects').getByRole('link', { name: /Winter/ })).toBeVisible();
  const box = (await card(page, 'Projects').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test('a viewer sees the projects with nothing to do and no buttons', async ({ page }) => {
  await open(page, 1457, true);
  await expect(card(page, 'Projects').getByRole('listitem').first()).toBeVisible();
  await expect(card(page, 'Projects').getByRole('button', { name: 'New project' })).toHaveCount(0);
  await expect(card(page, 'Integration').getByRole('button', { name: 'Goals' })).toHaveCount(0);
});

test('Nights keeps what is still needed beside the list, and no projects or facts', async ({ page }) => {
  await open(page, 1457);
  await page.goto('/object/M42?view=media&tab=nights');
  await expect(card(page, 'Integration').getByRole('listitem').first()).toContainText('6h 20m of 8h');
  await expect(card(page, 'Projects')).toHaveCount(0);
  await expect(card(page, 'Facts')).toHaveCount(0);
});

test('Processed shows large pictures with what went into them, counting the nights, and no cards', async ({ page }) => {
  await open(page, 1457);
  const picture = (id: string, over: object) => ({
    id: `processed:${id}`, kind: 'processed', objectId: 'M42', recordId: id, name: `${id}.jpg`, date: null, runDates: null, telescope: null, exposure: null,
    filter: null, frameCount: null, format: 'JPEG', size: 1, capturedAt: '2026-12-03T12:00:00Z', isFavorite: false, previewable: true, path: `M42/processed/${id}.jpg`,
    thumbUrl: null, previewUrl: null, downloadUrl: '/x', isImage: true, isFits: false, hasHistory: false, groupKey: 'all', ...over,
  });
  const nights = Array.from({ length: 10 }, (_, i) => `2026-11-${String(i + 10)}`);
  const items = [
    picture('a', { title: 'Orion in color', date: '2026-11-19', runDates: nights, integrationSec: 22800, finalOf: { id: 'p1', name: 'Winter' } }),
    picture('b', { date: '2026-11-12' }),
    picture('from-pixinsight', {}),
  ];
  const counts = { all: 3, sub: 0, telescope: 0, processed: 3, video: 0, project: 0 };
  await page.route('**/api/library/objects/*/media**', r => r.fulfill(json(ok({
    counts, totals: counts, nightCount: 0, facets: { telescopes: [], filters: [], nights: [], formats: [], panels: [] },
    groups: [{ key: 'all', label: 'none', date: null, telescope: null, count: 3, subCount: 0, frames: 0, exposure: null, integrationSec: null, integrationSource: null, pinned: false }],
    items, total: 3, nextOffset: null,
  }))));
  await page.goto('/object/M42?view=media&tab=processed');
  const rows = page.getByRole('region', { name: /Orion/ }).getByRole('listitem').filter({ has: page.getByRole('button') });
  await expect(rows.nth(0)).toContainText('Orion in color10 nights · 6h 20m·Winter');
  await expect(rows.nth(0).getByRole('link', { name: 'Winter' })).toHaveAttribute('href', '/projects/p1');
  await expect(rows.nth(1)).toContainText('Nov 12, 2026');
  await expect(rows.nth(2)).toContainText('from-pixinsight.jpgAdded Dec 3, 2026');
  expect((await rows.nth(0).boundingBox())!.width).toBeGreaterThan(400);
  await expect(card(page, 'Integration')).toHaveCount(0);
});
