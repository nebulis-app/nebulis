import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, ok, PROJECTS_API } from './fixtures/mocks';

const json = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(data)) });

const night = (date: string, included: boolean, pictured = false) =>
  ({ date, included, subFrames: 12, exposureSec: 7200, filters: ['IRCUT'], pictured });

const project = {
  id: 'p1', objectId: 'M42', objectName: 'Orion Nebula', name: 'Orion, winter', status: 'ready',
  finishedAt: null, includeNewNights: true, nights: ['2026-10-09'], subFrames: 12, exposureSec: 7200,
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
          { objectId: 'M42', objectName: 'Orion Nebula', nights: ['2026-10-01'], subFrames: 12, exposureSec: 7200, goals: [{ filter: 'Ha', goalSec: 36000, doneSec: 3600 }], projects: [] },
          { objectId: 'M45', objectName: 'Pleiades', nights: ['2026-09-01'], subFrames: 500, exposureSec: 18000, goals: [], projects: [] },
        ],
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
    await expect(page.getByText('1 night not stacked')).toBeVisible();

    await page.getByRole('link', { name: 'Orion, winter' }).click();
    await expect(page).toHaveURL(/\/projects\/p1$/);
    await expect(page.getByTestId('project-night-2026-10-09')).toBeVisible();
    // A night left out is offered under Add nights, not listed.
    await expect(page.getByTestId('project-night-2026-10-01')).toHaveCount(0);
  });

  test('says a project needs sub-frames, offers to get them, and says so as the next step', async ({ page }) => {
    const bare = {
      ...project, status: 'needsSubs', subFrames: 0, goal: null,
      objectNights: [{ ...night('2026-10-09', true), subFrames: 0 }],
    };
    await page.route(PROJECTS_API, route => route.fulfill(json(bare)));
    await page.goto('/projects/p1');

    await expect(page.getByText('Needs sub-frames')).toBeVisible();
    // The header and the Next step card both offer it.
    await expect(page.getByRole('button', { name: 'Get sub-frames' })).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Stack', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Next step' })).toBeVisible();
    await expect(page.getByText('These nights have no sub-frames on the server yet.')).toBeVisible();
    await expect(page.getByTestId('project-night-2026-10-09').getByText(/Moon \d+%/)).toBeVisible();
  });

  test('shows the new sub-frames as soon as they arrive, without a reload', async ({ page }) => {
    let synced = false;
    const bare = {
      ...project, status: 'needsSubs', subFrames: 0,
      objectNights: [{ ...night('2026-10-09', true), subFrames: 0 }],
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

    await expect(page.getByTestId('project-night-2026-10-09').getByText('Not stacked')).toBeVisible();
    await expect(page.getByTestId('project-night-2026-10-09').getByText('Stacked', { exact: true })).toBeVisible();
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
    await page.getByRole('combobox', { name: 'Sort by' }).selectOption('time');
    await expect(rows.first()).toContainText('Pleiades');

    await rows.filter({ hasText: 'Orion Nebula' }).getByRole('button', { name: 'Start project' }).click();
    await expect(page.getByRole('dialog').getByText('Orion Nebula').first()).toBeVisible();
  });

  test('processes a stack from the project and saves it', async ({ page }) => {
    const stack = { id: 'proc1', originalName: 'M42 stack.fit', title: '', date: '2026-10-09', runDates: null, uploadedAt: '2026-10-10T04:00:00.000Z', url: '/x', thumbUrl: null, previewUrl: null };
    await mockProjects(page);
    await page.route(/\/api\/projects\/p1$/, route => route.fulfill(json({ ...project, pictures: [stack] })));
    const recipe = { crop: null, background: null, color: null, denoise: null, stretch: { background: 0.12, blackSigma: 1.5, linked: false, lift: 0, shoulder: 0, coreProtect: 0, coreCurve: true, coreDetail: 0 }, adjust: { brightness: 0, contrast: 0, saturation: 1, localContrast: 0, veil: 0, skyCut: 0, skyDark: 0, starColor: 0, gasColor: 0 } };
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
    await page.getByRole('button', { name: 'Auto process', exact: true }).click();
    await page.getByRole('navigation', { name: 'Processing steps' }).getByRole('button', { name: 'Denoise' }).click();
    await expect(page.getByText('Noise removed')).toBeVisible();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await page.getByRole('button', { name: 'Save JPEG' }).click();

    await expect(page.getByText('Saved as M42 stack edit.jpg')).toBeVisible();
    // Auto process plans its own noise strength for the built-in method, stronger than GraXpert's.
    expect(exported).toEqual({ recipe: { ...auto, denoise: { method: 'native', strength: 0.6, sky: 0 }, sharpen: null, stars: null }, format: 'jpeg' });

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
    await expect(page).toHaveURL(/\/projects\/p1$/);
  });
});
