import { test, expect, type Page } from '@playwright/test';
import { mockAdminAuth, mockAllRoutes, ok, PROJECTS_API } from './fixtures/mocks';

const json = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(data)) });

const night = (date: string, included: boolean, pictured = false) =>
  ({ date, included, frames: 12, exposureSec: 7200, subFrames: 12, subFrameSec: 7200, filters: ['IRCUT'], pictured });

const project = {
  id: 'p1', objectId: 'M42', objectName: 'Orion Nebula', name: 'Orion, winter', status: 'ready',
  finishedAt: null, includeNewNights: true, nights: ['2026-10-09'], frames: 12, exposureSec: 7200, subFrames: 12, subFrameSec: 7200,
  unstackedNights: 1, goal: { goalSec: 14400, doneSec: 7200, leftSec: 7200 }, pictureUrl: null,
  updatedAt: '2026-10-10T04:00:00.000Z', notes: '', finalImageId: null,
  objectNights: [night('2026-10-09', true), night('2026-10-01', false)], pictures: [],
};

/** Serves one project and keeps what the page sends, so a test can read it back. */
async function mockProjects(page: Page) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  await page.route(PROJECTS_API, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice(url.pathname.indexOf('/projects'));
    if (request.method() !== 'GET') {
      sent.push({ method: request.method(), path, body: request.postDataJSON() });
      return route.fulfill(json(request.method() === 'DELETE' ? { deleted: true } : project));
    }
    if (path === '/projects/unassigned') {
      return route.fulfill(json({
        total: 2,
        objects: [
          { objectId: 'M42', objectName: 'Orion Nebula', nights: ['2026-10-01'], frames: 12, exposureSec: 7200, subFrames: 12, subFrameSec: 7200, goals: [{ filter: 'Ha', goalSec: 36000, doneSec: 3600 }], projects: [] },
          { objectId: 'M45', objectName: 'Pleiades', nights: ['2026-09-01'], frames: 600, exposureSec: 18000, subFrames: 500, subFrameSec: 15000, goals: [], projects: [] },
        ],
        noSubsTotal: 1,
        noSubs: [{ objectId: 'M51', objectName: 'Whirlpool Galaxy', nights: ['2026-08-01'], frames: 120, exposureSec: 1200 }],
      }));
    }
    return route.fulfill(json(path === '/projects' ? { projects: [project] } : project));
  });
  return sent;
}

/** Settings as the server sends them, with the two switches set. The later route wins over mockAllRoutes. */
const tools = (page: Page, stackingEnabled: boolean, processingEnabled: boolean) =>
  page.route(/\/api\/settings(\?.*)?$/, route => route.fulfill(json({ stackingEnabled, processingEnabled })));

const withStack = {
  ...project, status: 'stacked', goal: null, unstackedNights: 0, objectNights: [night('2026-10-09', true, true)],
  pictures: [{
    id: 'img1', objectId: 'M42', date: '2026-10-09', originalName: 'stack.fit', title: 'Stack', notes: '', url: '/api/x.fit',
    previewUrl: null, thumbUrl: null, uploadedAt: '2026-10-10T05:00:00.000Z', source: 'stack', runDates: [],
  }],
};

test.describe('Stacking and processing switches', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await mockAdminAuth(page);
    // No frame is waiting for a decision: a failed review request settles the next step at once.
    await page.route('**/library/objects/M42/frame-analysis/nights**', route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' }));
  });

  test('stacking off: the list and the project offer the export instead', async ({ page }) => {
    await mockProjects(page);
    await tools(page, false, true);
    await page.goto('/projects');
    await expect(page.getByText('Ready to export')).toBeVisible();
    await expect(page.getByText('1 night, 1 without a picture')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stack', exact: true })).toHaveCount(0);

    await page.getByRole('link', { name: 'Orion, winter' }).click();
    await expect(page.getByRole('button', { name: 'Export for stacking' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stack', exact: true })).toHaveCount(0);
  });

  test('processing off: a finished stack is downloaded, not processed', async ({ page }) => {
    await page.route(PROJECTS_API, route => route.fulfill(json(withStack)));
    await tools(page, true, false);
    await page.goto('/projects/p1');
    await expect(page.getByRole('link', { name: 'Download stack' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Process' })).toHaveCount(0);
  });

  test('both off: nothing to stack or process, and a picture can be added', async ({ page }) => {
    await page.route(PROJECTS_API, route => route.fulfill(json(withStack)));
    await tools(page, false, false);
    await page.goto('/projects/p1');
    await expect(page.getByText('Every night has a picture')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download stack' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Add picture' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('both off: a night without sub-frames still counts as not in a picture', async ({ page }) => {
    const [first] = withStack.objectNights;
    await page.route(PROJECTS_API, route => route.fulfill(json({
      ...withStack, nights: [...withStack.nights, '2026-09-01'],
      objectNights: [...withStack.objectNights, { ...first, date: '2026-09-01', included: true, subFrames: 0, subFrameSec: 0, pictured: false }],
    })));
    await tools(page, false, false);
    await page.goto('/projects/p1');
    await expect(page.getByText('1 of 2 nights are in a picture')).toBeVisible();
  });

  test('the gear on Projects opens the switches', async ({ page }) => {
    await mockProjects(page);
    await page.goto('/projects');
    await page.getByRole('link', { name: 'Stacking and processing settings' }).click();
    await expect(page.getByRole('switch', { name: 'Stack in Nebulis' })).toBeChecked();
    await expect(page.getByRole('switch', { name: 'Process in Nebulis' })).toBeChecked();
    await page.getByRole('switch', { name: 'Process in Nebulis' }).click();
    await expect(page.getByText('Processing tools')).toHaveCount(0);
  });
});
