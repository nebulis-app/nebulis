import { test, expect, type Page } from '@playwright/test';
import { mockAdminAuth, mockAllRoutes, ok, PROJECTS_API } from './fixtures/mocks';

const BOARD_API = /^https?:\/\/[^/]+\/api(\/v1)?\/board([/?]|$)/;

const json = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(data)) });

const night = (date: string, included: boolean, pictured = false) =>
  ({ date, included, frames: 12, exposureSec: 7200, subFrames: 12, subFrameSec: 7200, filters: ['IRCUT'], pictured });

const project = {
  id: 'p1', objectId: 'M42', objectName: 'Orion Nebula', name: 'Orion, winter', status: 'ready',
  finishedAt: null, includeNewNights: true, nights: ['2026-10-09'], frames: 12, exposureSec: 7200, subFrames: 12, subFrameSec: 7200,
  unstackedNights: 1, goal: { goalSec: 14400, doneSec: 7200, leftSec: 7200 }, pictureUrl: null,
  updatedAt: '2026-10-10T04:00:00.000Z', notes: '', finalImageId: null, finalIsCurrent: false,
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

test.describe('Projects', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  test('lists a project with its status, and opens it from the menu', async ({ page }) => {
    await mockProjects(page);
    await page.goto('/library');
    await page.getByRole('link', { name: 'Projects', exact: true }).first().click();

    await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
    await expect(page.getByText('Ready to stack')).toBeVisible();
    await expect(page.getByText('1 night, 1 not stacked')).toBeVisible();

    await page.getByRole('link', { name: 'Orion, winter' }).click();
    await expect(page).toHaveURL(/\/projects\/p1$/);
    await expect(page.getByTestId('project-night-2026-10-09')).toBeVisible();
    // A night left out is offered under Add nights, not listed.
    await expect(page.getByTestId('project-night-2026-10-01')).toHaveCount(0);
  });

  test('switches the project list between grid and list, and remembers it', async ({ page }) => {
    await mockProjects(page);
    await page.goto('/projects');
    const view = page.getByRole('button', { name: 'Projects layout' });
    const grid = page.getByRole('menuitemradio', { name: 'Grid' });
    const list = page.getByRole('menuitemradio', { name: 'List', exact: true });
    const projects = page.locator('ul').filter({ hasText: 'Orion, winter' });

    await view.click();
    await expect(grid).toHaveAttribute('aria-checked', 'true');
    await expect(projects).toHaveClass(/grid/);

    await list.click();
    await expect(list).toHaveAttribute('aria-checked', 'true');
    await expect(grid).toHaveAttribute('aria-checked', 'false');
    await expect(projects).toHaveClass(/divide-y/);
    await expect(page.getByRole('link', { name: 'Orion, winter' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stack', exact: true })).toBeVisible();

    await page.reload();
    await expect(projects).toHaveClass(/divide-y/);
    await view.click();
    await expect(list).toHaveAttribute('aria-checked', 'true');
  });

  test('says a project needs sub-frames, offers to get them in the header', async ({ page }) => {
    const bare = {
      ...project, status: 'needsSubs', subFrames: 0, subFrameSec: 0, goal: null,
      objectNights: [{ ...night('2026-10-09', true), subFrames: 0, subFrameSec: 0 }],
    };
    await page.route(PROJECTS_API, route => route.fulfill(json(bare)));
    await page.goto('/projects/p1');

    await expect(page.getByText('Needs sub-frames')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Get sub-frames' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Stack', exact: true })).toHaveCount(0);
    await expect(page.getByText('These nights have no sub-frames on the server yet')).toBeVisible();
    // What was shot, and that none of it can be stacked here.
    const row = page.getByTestId('project-night-2026-10-09');
    await expect(row).toContainText(/IRCUT · No sub-frames on the server.*12.*2h.*\d+%/s, { useInnerText: true });
    // A narrow page has one line in place of the columns.
    await page.setViewportSize({ width: 1000, height: 800 });
    await expect(row).toContainText(/12 frames shot · IRCUT · 2h · .*Moon \d+% · No sub-frames on the server/, { useInnerText: true });
  });

  test('shows the new sub-frames as soon as they arrive, without a reload', async ({ page }) => {
    let synced = false;
    const bare = {
      ...project, status: 'needsSubs', subFrames: 0, subFrameSec: 0,
      objectNights: [{ ...night('2026-10-09', true), subFrames: 0, subFrameSec: 0 }],
    };
    await page.route(PROJECTS_API, route => route.fulfill(json(synced ? project : bare)));
    await page.route('**/library/objects/M42/sync-subframes', route => {
      synced = true;
      return route.fulfill(json({ started: true, objectId: 'M42' }));
    });
    await page.route('**/library/import/status', route => route.fulfill(json({
      running: false, runId: 'r1', filesDone: 12, filesTotal: 12, skippedFiles: 0, error: null, lastRun: null,
    })));
    await page.goto('/projects/p1');

    await page.getByRole('button', { name: 'Get sub-frames' }).first().click();
    await expect(page.getByText('Ready to stack')).toBeVisible();
  });

  test('marks the night stacked when the stack finishes, without a reload', async ({ page }) => {
    let polls = 0;
    const stacked = { ...project, status: 'stacked', unstackedNights: 0, objectNights: [night('2026-10-09', true, true)] };
    const run = { id: 's1', specId: 'spec', nights: ['2026-10-09'], createdAt: new Date().toISOString(), stage: 'stacking', done: 1, total: 2, report: null, error: null };
    await page.route(PROJECTS_API, route => route.fulfill(json(polls > 1 ? stacked : project)));
    await page.route('**/library/stacks?*', route => {
      polls++;
      return route.fulfill(json({ runs: [{ ...run, state: polls > 1 ? 'done' : 'running', finishedAt: null }] }));
    });
    await page.goto('/projects/p1');

    await expect(page.getByTestId('project-night-2026-10-09')).toBeVisible();
    await expect(page.getByTestId('project-night-2026-10-09').getByText('Stacked', { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('project-night-2026-10-09').getByText('Stacked', { exact: true }).filter({ visible: true })).toBeVisible();
  });

  test('downloads the stacked file itself, not its preview', async ({ page }) => {
    const stack = {
      id: 'i1', objectId: 'M42', date: '2026-10-09', filename: 's.fit', originalName: 'M42 stack.fit', title: '', notes: '', size: 1,
      mimeType: 'image/fits', uploadedAt: '2026-10-10T04:00:00.000Z', url: '/api/v1/library/processed-images/i1', path: 'M42/processed/s.fit',
      thumbUrl: null, previewUrl: null, runId: null, runDates: null, source: 'nebulis-stack',
    };
    await page.route(PROJECTS_API, route => route.fulfill(json({ ...project, pictures: [stack] })));
    await page.goto('/projects/p1');

    await page.getByRole('tab', { name: /Stacks and pictures/ }).click();
    const link = page.getByRole('link', { name: 'Download' });
    await expect(link).toHaveAttribute('href', stack.url);
    await expect(link).toHaveAttribute('download', 'M42 stack.fit');
  });

  test('offers the stack report and deleting a picture in its more menu', async ({ page }) => {
    const stack = {
      id: 'i1', objectId: 'M42', date: '2026-10-09', filename: 's.fit', originalName: 'M42 stack.fit', title: '', notes: '', size: 1,
      mimeType: 'image/fits', uploadedAt: '2026-10-10T04:00:00.000Z', url: '/api/v1/library/processed-images/i1', path: 'M42/processed/s.fit',
      thumbUrl: null, previewUrl: null, runId: 'run-1', runDates: null, source: 'nebulis-stack',
    };
    const run = {
      id: 'run-1', objectId: 'M42', specId: 'spec', nights: ['2026-10-09'], filter: 'IRCUT', panel: null, rigLabel: null, rejection: 'auto', combineGains: false,
      state: 'done', stage: null, done: 12, total: 12, error: null, processedId: 'i1',
      createdAt: '2026-10-10T04:00:00.000Z', startedAt: '2026-10-10T04:00:00.000Z', finishedAt: '2026-10-10T04:01:00.000Z',
      report: {
        framesUsed: 12, framesTotal: 12, exposureSec: 7200, leftOut: [], calibration: { dark: 'missing', flat: 'missing', bias: 'notNeeded' },
        warnings: [], coverage: null, reference: 'frame.fit', fwhmPx: 2.5, solved: true, width: 1080, height: 1920, seconds: 42,
      },
    };
    let deleted: string | null = null;
    await page.route(PROJECTS_API, route => route.fulfill(json({ ...project, pictures: [stack] })));
    await page.route(/\/api\/library\/stacks\?/, route => route.fulfill(json({ runs: [run] })));
    await page.route('**/api/library/objects/M42/processed-images/i1', route => {
      if (route.request().method() !== 'DELETE') return route.continue();
      deleted = new URL(route.request().url()).pathname;
      return route.fulfill(json({ deleted: true, id: 'i1' }));
    });
    await page.goto('/projects/p1');
    await page.getByRole('tab', { name: /Stacks and pictures/ }).click();

    await expect(page.getByRole('button', { name: 'Stack report' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Actions for M42 stack.fit' }).click();
    await page.getByRole('menuitem', { name: 'Stack report' }).click();
    await expect(page.getByRole('dialog')).toContainText('How it was made');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('button', { name: 'Actions for M42 stack.fit' }).click();
    await page.getByRole('menuitem', { name: 'Delete picture' }).click();
    await expect(page.getByRole('dialog')).toContainText('frames and nights stay in your library');
    expect(deleted).toBeNull();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete picture' }).click();
    await expect.poll(() => deleted).toBe('/api/library/objects/M42/processed-images/i1');
  });

  test('starts both columns on one line, under the tabs', async ({ page }) => {
    await mockProjects(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/projects/p1');

    const box = async (testId: string) => (await page.getByTestId(testId).boundingBox())!;
    const tabs = (await page.getByRole('tablist').boundingBox())!;
    const panel = (await page.getByRole('tabpanel').boundingBox())!;
    const aside = await box('project-tonight');
    expect(aside.y).toBe(panel.y);
    expect(aside.y).toBeGreaterThan(tabs.y + tabs.height);
    // The tab line runs across both columns.
    expect(tabs.x + tabs.width).toBeCloseTo(aside.x + aside.width, 0);
  });

  test('lines up the figures of every night, and the controls sit in the same panel', async ({ page }) => {
    const mixed = {
      ...project, goal: null, nights: ['2026-10-09', '2026-10-01'],
      objectNights: [night('2026-10-09', true, true), { ...night('2026-10-01', true), frames: 1590, subFrames: 0, subFrameSec: 0 }],
    };
    await page.route(PROJECTS_API, route => route.fulfill(json(mixed)));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/projects/p1');

    const times = page.getByTestId(/^project-night-/).getByText('2h', { exact: false }).filter({ visible: true });
    await expect(times).toHaveCount(2);
    expect((await times.nth(0).boundingBox())!.x).toBe((await times.nth(1).boundingBox())!.x);

    const panel = page.getByRole('tabpanel');
    await expect(panel.getByText('1 night has no sub-frames on the server.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Get from telescope' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Add nights' })).toBeVisible();
    await expect(panel.getByRole('checkbox', { name: 'Add new nights automatically' })).toBeChecked();
  });

  test('offers to finish a project whose final picture is chosen', async ({ page }) => {
    const picture = (id: string, name: string, uploadedAt: string) => ({
      id, objectId: 'M42', date: '2026-10-09', runDates: null, originalName: name, title: '', uploadedAt,
      mimeType: 'image/png', url: `/api/v1/library/processed-images/${id}`, path: `M42/processed/${name}`, thumbUrl: null, previewUrl: null,
    });
    const ready = {
      ...project, status: 'pictureReady', unstackedNights: 0, goal: null, finalIsCurrent: true, finalImageId: 'edit1',
      objectNights: [night('2026-10-09', true, true)],
      pictures: [picture('i1', 's.fit', '2026-10-10T04:00:00.000Z'), picture('edit1', 's edit.png', '2026-10-11T04:00:00.000Z')],
    };
    // The next step waits for the review queue, so it has to answer: every frame measured, nothing to decide.
    await page.route('**/frame-analysis/nights*', route => route.fulfill(json({
      objectId: 'M42', nights: [{ date: '2026-10-09', total: 12, measured: 12, pending: 0, failures: {}, frames: [] }],
    })));
    const sent: unknown[] = [];
    await page.route(PROJECTS_API, route => {
      if (route.request().method() === 'PATCH') sent.push(route.request().postDataJSON());
      return route.fulfill(json(ready));
    });
    await page.goto('/projects/p1');

    await expect(page.getByText('Picture ready', { exact: true })).toBeVisible();
    await expect(page.getByText('Your final picture is chosen')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Process', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Mark finished' }).click();
    await expect.poll(() => sent).toContainEqual({ finished: true });
  });

  test('says on the list that frames wait for review, as the project does', async ({ page }) => {
    await mockProjects(page);
    await page.route('**/frame-analysis/nights*', route => route.fulfill(json({
      objectId: 'M42', nights: [{ date: '2026-10-09', total: 12, measured: 12, pending: 0, failures: {}, frames: [{ path: 'M42/a.fit', review: null, verdict: { grade: 'bad', flags: [] } }] }],
    })));
    await page.goto('/projects');

    await expect(page.getByText('Review frames', { exact: true })).toBeVisible();
    await expect(page.getByText('Ready to stack', { exact: true })).toHaveCount(0);
  });

  test('says where the projects went when every one is finished', async ({ page }) => {
    await page.route(PROJECTS_API, route => {
      const unassigned = new URL(route.request().url()).pathname.endsWith('/unassigned');
      return route.fulfill(json(unassigned
        ? { total: 0, objects: [], noSubsTotal: 0, noSubs: [] }
        : { projects: [{ ...project, status: 'finished', finishedAt: '2026-10-11T04:00:00.000Z' }] }));
    });
    await page.goto('/projects');

    await expect(page.getByText('Every project is finished. You will find them under Finished.')).toBeVisible();
  });

  test('says how much the goal still needs when the sub-frames are not on the server', async ({ page }) => {
    await page.route(PROJECTS_API, route => route.fulfill(json({
      ...project, status: 'collecting', subFrames: 0, subFrameSec: 0,
      objectNights: [{ ...night('2026-10-09', true), subFrames: 0, subFrameSec: 0 }],
    })));
    await page.goto('/projects/p1');

    await expect(page.getByText('These nights have no sub-frames on the server yet · 2h left')).toBeVisible();
  });

  test('leaves a night out and adds it back', async ({ page }) => {
    const sent = await mockProjects(page);
    await page.goto('/projects/p1');

    await page.getByRole('button', { name: /^Actions for/ }).click();
    await page.getByRole('menuitem', { name: /out of this project$/ }).click();
    await expect.poll(() => sent.at(-1)).toEqual({ method: 'PUT', path: '/projects/p1/nights', body: { dates: ['2026-10-09'], included: false } });

    await page.getByRole('button', { name: 'Add nights' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect.poll(() => sent.at(-1)).toEqual({ method: 'PUT', path: '/projects/p1/nights', body: { dates: ['2026-10-01'], included: true } });
  });

  test('deletes a project only after saying what stays', async ({ page }) => {
    const sent = await mockProjects(page);
    await page.goto('/projects/p1');

    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Delete project' }).click();
    await expect(page.getByText(/stay in your library/)).toBeVisible();
    expect(sent).toHaveLength(0);

    await page.getByRole('dialog').getByRole('button', { name: 'Delete project' }).click();
    await expect.poll(() => sent.at(-1)?.method).toBe('DELETE');
    await expect(page).toHaveURL(/\/projects$/);
  });

  test('offers Start project for data not in one', async ({ page }) => {
    await mockProjects(page);
    await page.goto('/projects?tab=loose');

    await expect(page.getByRole('link', { name: 'Orion Nebula' })).toBeVisible();
    await expect(page.getByText('Ha: 1h of 10h')).toBeVisible();
    // Latest night first, until another order is chosen.
    const rows = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Start project' }) });
    await expect(rows.first()).toContainText('Orion Nebula');
    await page.getByRole('button', { name: 'Sort by' }).click();
    await page.getByRole('option', { name: 'Most time' }).click();
    await expect(rows.first()).toContainText('Pleiades');

    await rows.filter({ hasText: 'Orion Nebula' }).getByRole('button', { name: 'Start project' }).click();
    await expect(page.getByRole('dialog').getByText('Orion Nebula').first()).toBeVisible();
  });

  test('keeps objects without sub-frames in a closed list', async ({ page }) => {
    await mockProjects(page);
    await page.goto('/projects?tab=loose');

    const more = page.getByRole('button', { name: '1 object without sub-frames here' });
    await expect(more).toBeVisible();
    await expect(page.getByRole('link', { name: 'Whirlpool Galaxy' })).toHaveCount(0);
    await more.click();
    await expect(page.getByRole('link', { name: 'Whirlpool Galaxy' })).toBeVisible();
    await expect(page.getByText('120 frames shot')).toBeVisible();
  });

  test('processes a stack from the project and saves it', async ({ page }) => {
    const stack = { id: 'proc1', originalName: 'M42 stack.fit', title: '', date: '2026-10-09', runDates: null, uploadedAt: '2026-10-10T04:00:00.000Z', url: '/x', thumbUrl: null, previewUrl: null };
    await mockProjects(page);
    await page.route(/\/api\/projects\/p1$/, route => route.fulfill(json({ ...project, pictures: [stack] })));
    const recipe = { crop: null, background: null, color: null, denoise: null, stars: null, stretch: { background: 0.12, blackSigma: 1.5, linked: false, lift: 0, shoulder: 0, coreProtect: 0, coreCurve: true, coreDetail: 0 }, adjust: { brightness: 0, contrast: 0, saturation: 1, localContrast: 0, veil: 0, skyCut: 0, skyDark: 0, starColor: 0, gasColor: 0 } };
    const auto = { ...recipe, denoise: { method: 'native', strength: 0.5, sky: 0 } };
    let exported: unknown;
    let saved: unknown;
    await page.route(/\/api\/image-edits\//, async route => {
      const url = route.request().url();
      // A bitmap, since Adjust's Auto reads the pixels: two of dark gray.
      if (url.endsWith('/preview')) return route.fulfill({ status: 200, contentType: 'image/bmp', body: Buffer.from('Qk0+AAAAAAAAADYAAAAoAAAAAgAAAAEAAAABABgAAAAAAAgAAAATCwAAEwsAAAAAAAAAAAAAGRkZGRkZAAA=', 'base64') });
      if (url.endsWith('/stages')) return route.fulfill(json({}));
      if (url.endsWith('/snapshots')) return route.fulfill(json([]));
      if (url.endsWith('/export')) { exported = route.request().postDataJSON(); return route.fulfill(json({ id: 'proc2', originalName: 'M42 stack edit.jpg' })); }
      if (route.request().method() === 'PUT') { saved = route.request().postDataJSON(); return route.fulfill(json({ saved: true })); }
      return route.fulfill(json({ imageId: 'proc1', objectId: 'M42', objectName: 'Orion Nebula', name: 'M42 stack.fit', width: 100, height: 100, color: true, linear: true, graxpert: false, stack: null, recipe, autoRecipe: auto, vividRecipe: auto, profiles: Object.fromEntries(['standard', 'galaxy', 'faintNebula', 'brightNebula', 'cluster'].map(id => [id, { background: 0.12, blackSigma: 1.5, lift: 0, shoulder: 0 }])), profile: 'standard' }));
    });

    await page.goto('/projects/p1');
    await page.getByRole('link', { name: 'Process', exact: true }).click();
    await expect(page).toHaveURL(/\/edit\/proc1$/);
    await page.getByRole('button', { name: /^Auto process:/ }).click();
    await page.getByRole('navigation', { name: 'Processing steps' }).getByRole('button', { name: 'Denoise' }).click();
    await expect(page.getByText('Noise removed')).toBeVisible();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await page.getByRole('button', { name: 'Save JPEG' }).click();

    await expect(page.getByText('Saved as M42 stack edit.jpg')).toBeVisible();
    // Auto process plans its own noise strength for the built-in method, stronger than GraXpert's.
    expect(exported).toEqual({ recipe: { ...auto, denoise: { method: 'native', strength: 0.6, sky: 0 }, sharpen: null, stars: null }, format: 'jpeg' });

    // The way back: the object page, on its processed pictures. Keep editing closes the card.
    await expect(page.getByRole('button', { name: 'View on Orion Nebula' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep editing' }).click();

    // Adjust has an Auto of its own, measured on the picture.
    await page.getByRole('navigation', { name: 'Processing steps' }).getByRole('button', { name: 'Adjust' }).click();
    await page.getByRole('region', { name: 'Adjust' }).getByRole('button', { name: 'Auto' }).click();
    await expect.poll(() => (saved as { recipe: { adjust: { contrast: number } } } | undefined)?.recipe.adjust.contrast ?? 0).toBeGreaterThan(0);
    await page.getByRole('region', { name: 'Adjust' }).getByRole('button', { name: 'Reset' }).click();

    // The magnifier zooms by itself, for large and small objects.
    const loupe = page.getByRole('group', { name: 'Magnifier zoom' });
    await loupe.getByRole('button', { name: 'Magnify more' }).click();
    await expect(loupe.locator('output')).toHaveText('200%');
    for (let i = 0; i < 3; i++) await loupe.getByRole('button', { name: 'Magnify less' }).click();
    await expect(loupe.locator('output')).toHaveText('25%');
    await expect(loupe.getByRole('button', { name: 'Magnify less' })).toBeDisabled();
    // Close in there is somewhere to go, and a drag moves what it shows.
    for (let i = 0; i < 4; i++) await loupe.getByRole('button', { name: 'Magnify more' }).click();
    const glass = page.getByRole('application', { name: /^Magnified spot/ });
    const shown = glass.locator('img');
    const was = await shown.getAttribute('style');
    const g = (await glass.boundingBox())!;
    await page.mouse.move(g.x + g.width * 0.7, g.y + g.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width * 0.3, g.y + g.height * 0.3, { steps: 4 });
    await page.mouse.up();
    await expect(shown).not.toHaveAttribute('style', was!);

    // Pinching a trackpad zooms the picture, a drag moves it, and 0 fits it again.
    const stage = page.getByRole('application', { name: /^Picture/ });
    const picture = stage.locator('> div').first();
    const percent = async () => Number.parseInt(await page.getByRole('group', { name: 'Zoom', exact: true }).locator('output').innerText(), 10);
    const fitted = await percent();
    await stage.dispatchEvent('wheel', { ctrlKey: true, deltaY: -50 });
    await stage.dispatchEvent('wheel', { ctrlKey: true, deltaY: -50 });
    await expect.poll(percent).toBeGreaterThan(fitted * 2);
    const before = await picture.getAttribute('style');
    const room = (await stage.boundingBox())!;
    // The pinch was in the top left corner, so there is only room to drag up and left.
    await page.mouse.move(room.x + room.width * 0.4, room.y + room.height * 0.7);
    await page.mouse.down();
    await page.mouse.move(room.x + room.width * 0.2, room.y + room.height * 0.5, { steps: 4 });
    await page.mouse.up();
    await expect(picture).not.toHaveAttribute('style', before!);
    await stage.press('0');
    await expect.poll(percent).toBe(fitted);

    // So do two fingers on a touch screen.
    await stage.evaluate(el => {
      // Made-up pointers cannot be captured.
      el.setPointerCapture = () => {};
      const r = el.getBoundingClientRect();
      const finger = (type: string, pointerId: number, dx: number) => el.dispatchEvent(new PointerEvent(type,
        { bubbles: true, pointerId, pointerType: 'touch', clientX: r.left + r.width / 2 + dx, clientY: r.top + r.height / 2 }));
      finger('pointerdown', 1, -20);
      finger('pointerdown', 2, 20);
      finger('pointermove', 1, -60);
      finger('pointermove', 2, 60);
      finger('pointerup', 1, -60);
      finger('pointerup', 2, 60);
    });
    await expect.poll(percent).toBeGreaterThan(fitted * 2);
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    await expect.poll(percent).toBe(fitted);

    // A crop drawn on the picture with the mouse is kept once applied.
    await page.getByRole('navigation', { name: 'Processing steps' }).getByRole('button', { name: 'Crop' }).click();
    const area = page.getByRole('application', { name: /^Crop area/ });
    const at = (await area.boundingBox())!;
    // The picture opens with no box: draw one, then pull its bottom right corner in.
    const drag = async (from: [number, number], to: [number, number]) => {
      await page.mouse.move(at.x + at.width * from[0], at.y + at.height * from[1]);
      await page.mouse.down();
      await page.mouse.move(at.x + at.width * to[0], at.y + at.height * to[1], { steps: 4 });
      await page.mouse.up();
    };
    await drag([0.2, 0.25], [0.95, 0.9]);
    await drag([0.95, 0.9], [0.9, 0.75]);
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect.poll(() => (saved as { recipe: { crop: Record<string, number> } }).recipe.crop?.left).toBeCloseTo(0.2, 1);
    const cut = (saved as { recipe: { crop: Record<string, number> } }).recipe.crop;
    expect([cut.top, cut.right, cut.bottom].map(v => Math.round(v * 20) / 20)).toEqual([0.25, 0.1, 0.25]);
    await page.getByRole('link', { name: 'Back' }).click();
    // The crop came after the picture was saved, so the page asks first.
    await page.getByRole('dialog', { name: 'Save before you leave?' }).getByRole('button', { name: 'Leave without saving' }).click();
    await expect(page).toHaveURL(/\/projects\/p1$/);
  });
});

test.describe('Projects board', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  test('shows each project in its column and moves one from its menu', async ({ page }) => {
    const card = {
      ...project, stage: 'ready', autoStage: 'ready', movedAt: null, publication: null, nightsSincePublished: 0,
    };
    const sent: { path: string; body: unknown }[] = [];
    await page.route(BOARD_API, async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'PUT') {
        sent.push({ path: url.pathname.slice(url.pathname.indexOf('/board')), body: request.postDataJSON() });
        return route.fulfill(json({ ...card, stage: 'processing', movedAt: '2026-10-11T10:00:00.000Z' }));
      }
      return route.fulfill(json({
        stages: ['new', 'collecting', 'ready', 'processing', 'review', 'publish', 'published', 'paused'],
        projects: [card],
        loose: { total: 1, objects: [{ objectId: 'M45', objectName: 'Pleiades', nights: ['2026-09-01'], subFrames: 500, exposureSec: 18000, goals: [], projects: [] }] },
      }));
    });
    await mockProjects(page);
    await page.goto('/projects?tab=board');

    await expect(page.getByRole('tab', { name: 'Board' })).toHaveAttribute('aria-selected', 'true');
    const ready = page.locator('section[aria-label="ready"]');
    await expect(ready.getByRole('link', { name: 'Orion, winter' })).toBeVisible();
    await expect(page.locator('section[aria-label="new"]').getByText('Pleiades')).toBeVisible();

    await ready.getByRole('button', { name: 'Start processing' }).click();
    await expect.poll(() => sent).toEqual([{ path: '/board/projects/p1', body: { stage: 'processing' } }]);

    await ready.getByRole('combobox', { name: 'Column for Orion, winter' }).selectOption('paused');
    await expect.poll(() => sent.at(-1)).toEqual({ path: '/board/projects/p1', body: { stage: 'paused' } });
  });

  test('shows the same column on the list and on the project, and moves it from its page', async ({ page }) => {
    const card = { ...project, stage: 'publish', autoStage: 'publish', movedAt: null, publication: null, nightsSincePublished: 0 };
    const sent: unknown[] = [];
    await page.route(BOARD_API, async route => {
      const request = route.request();
      if (request.method() === 'PUT') {
        sent.push(request.postDataJSON());
        return route.fulfill(json({ ...card, stage: 'review', movedAt: '2026-10-11T10:00:00.000Z' }));
      }
      return route.fulfill(json({ stages: ['new', 'collecting', 'ready', 'processing', 'review', 'publish', 'published', 'paused'], projects: [card], loose: { total: 0, objects: [] } }));
    });
    await mockProjects(page);
    await page.goto('/projects');
    await expect(page.getByText('To publish', { exact: true })).toBeVisible();

    await page.goto('/projects/p1');
    const column = page.getByRole('combobox', { name: 'Column for Orion, winter' });
    await expect(column).toHaveValue('publish');
    await column.selectOption('review');
    await expect.poll(() => sent).toEqual([{ stage: 'review' }]);
  });
});
test.describe('Projects on the object and night pages', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await mockAdminAuth(page);
  });
  const card = (page: Page) => page.getByRole('region', { name: 'Projects', exact: true });

  test('an object in no project has a slim card whose plus starts one', async ({ page }) => {
    await page.goto('/object/M42');
    await expect(card(page).getByRole('link')).toHaveCount(0);
    await card(page).getByRole('button', { name: 'Start project' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('an object in a project links to it, and can start another', async ({ page }) => {
    await page.route(PROJECTS_API, r => r.fulfill(json({ projects: [project] })));
    await page.goto('/object/M42');
    await expect(card(page).getByRole('link', { name: 'Orion, winter' })).toHaveAttribute('href', '/projects/p1');
    await expect(card(page).getByRole('button', { name: 'Start project' })).toBeVisible();
  });

  test('a night lists only the projects that hold it, and the plus adds the night', async ({ page }) => {
    await page.route(PROJECTS_API, r => r.fulfill(json({ projects: [{ ...project, nights: ['2024-03-15'] }, { ...project, id: 'p2', name: 'Another' }] })));
    await page.goto('/observations/M42/2024-03-15');
    await expect(card(page).getByRole('link')).toHaveText([/^Orion, winter/]);
    await card(page).getByRole('button', { name: 'Add to project' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });
});

test('a viewer sees no Projects card when there is nothing to open', async ({ page }) => {
  await mockAllRoutes(page);
  await mockAdminAuth(page);
  await page.route('**/api/auth/me', async r => { await r.fulfill(json({ id: 2, username: 'guest', role: 'viewer' })); });
  const asked = page.waitForResponse(PROJECTS_API);
  await page.goto('/object/M42');
  await asked;
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Projects', exact: true })).toHaveCount(0);
});
