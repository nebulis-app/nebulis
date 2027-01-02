import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockViewerAuth, MOCK, json, ok } from './fixtures/mocks';

/**
 * Stack: combines an object's kept frames on the server. The dialog picks nights and stacks, the object page shows
 * how far it is, and the finished stack lands in Processed with a report. The stacking itself is covered by
 * tests/backend/stacking; here the server is mocked.
 */

const planned = (over: Record<string, unknown> = {}) => ({
  id: 'lp', filter: 'LP', rigLabel: null, panel: null, gain: 80, gains: [80], combineGains: false, binning: 1, exposures: [{ seconds: 30, frames: 285 }],
  nights: ['2024-02-10', '2024-03-15'], totalFrames: 285, shotFrames: 310, exposureSec: 8550,
  calibration: { dark: 'matched', flat: 'missing', bias: 'notNeeded' }, bytesNeeded: 2_100_000_000, ...over,
});

const aRun = (over: Record<string, unknown> = {}) => ({
  id: 'run-1', objectId: 'M42', specId: 'lp', nights: ['2024-02-10', '2024-03-15'], filter: 'LP', panel: null, rigLabel: null,
  rejection: 'auto', combineGains: false, state: 'running', stage: 'aligning', done: 120, total: 285, error: null, report: null, processedId: null,
  createdAt: new Date().toISOString(), startedAt: new Date().toISOString(), finishedAt: null, ...over,
});

const report = {
  framesUsed: 283, framesTotal: 285, exposureSec: 8490,
  leftOut: [{ name: 'Light_M42_0007.fit', reason: 'fewStars' }, { name: 'Light_M42_0042.fit', reason: 'dim' }],
  calibration: { dark: 'matched', flat: 'missing', bias: 'notNeeded' }, warnings: [], coverage: null, reference: 'Light_M42_0100.fit',
  fwhmPx: 3.2, solved: true, width: 1080, height: 1920, seconds: 150,
};
const finished = () => aRun({ state: 'done', stage: null, report, processedId: 'proc-1', finishedAt: new Date().toISOString() });

const picture = {
  id: 'proc-1', objectId: 'M42', date: null, filename: 'stack.fit', originalName: 'M42 stack LP 283x30s 2024-03-15.fit', title: '', notes: '',
  size: 24_000_000, mimeType: 'application/fits', uploadedAt: new Date().toISOString(), url: '/api/library/processed-images/proc-1',
  path: 'M42/processed/stack.fit', thumbUrl: null, previewUrl: null, runId: 'r', runDates: ['2024-02-10', '2024-03-15'], source: 'nebulis-stack',
};
const media = (items: unknown[]) => {
  const counts = { all: items.length, processed: items.length, telescope: 0, nights: 0, sub: 0, project: 0, video: 0 };
  return {
    counts, totals: counts, facets: { telescopes: [], filters: [], nights: [], formats: [] },
    groups: items.length ? [{ key: '_across', date: null, label: 'across', telescope: null, integrationSource: null, count: items.length, subCount: 0, frames: 0, exposure: null, integrationSec: null }] : [],
    items, total: items.length, nextOffset: null,
  };
};
const mediaItem = {
  id: 'processed:proc-1', kind: 'processed', objectId: 'M42', recordId: 'proc-1', name: picture.originalName, date: null, runDates: picture.runDates,
  telescope: null, exposure: null, filter: null, format: 'FITS', size: picture.size, path: picture.path, capturedAt: picture.uploadedAt,
  thumbUrl: null, previewUrl: null, frameCount: null, previewable: false, downloadUrl: picture.url, isFavorite: false, isImage: false, isFits: true, hasHistory: false,
  groupKey: '_across', processed: picture,
};

/** The stacking answers, changeable while a test runs. */
async function mockStacks(page: Page, options: { stacks?: unknown[]; runs?: ReturnType<typeof aRun>[]; bytesFree?: number } = {}) {
  const state = { runs: options.runs ?? [], posts: [] as { path: string; body: unknown }[], finished: false };
  await page.route('**/api/library/objects/M42/sessions', r => r.fulfill(json(ok(MOCK.sessions.map(s => ({ ...s, subFrameCount: 40 }))))));
  await page.route('**/api/library/objects/M42/sessions/*/frame-analysis', r =>
    r.fulfill(json(ok({ objectId: 'M42', date: '', frames: [], reference: null, measured: 0, total: 0, pending: 0, failures: {} }))));
  await page.route('**/api/library/objects/M42/media**', r => r.fulfill(json(ok(media(state.finished ? [mediaItem] : [])))));
  await page.route('**/api/library/objects/M42/processed-images', r => r.fulfill(json(ok(state.finished ? [picture] : []))));
  await page.route('**/api/library/objects/M42/stacks/plan', async r => {
    state.posts.push({ path: 'plan', body: r.request().postDataJSON() });
    await r.fulfill(json(ok({ stacks: options.stacks ?? [planned()], unmeasured: 0, bytesFree: options.bytesFree ?? 100_000_000_000 })));
  });
  await page.route('**/api/library/objects/M42/stacks', async r => {
    state.posts.push({ path: 'start', body: r.request().postDataJSON() });
    state.runs = [aRun()];
    await r.fulfill(json(ok({ runs: state.runs })));
  });
  await page.route('**/api/library/stacks?**', r => r.fulfill(json(ok({ runs: state.runs }))));
  await page.route('**/api/library/stacks/*/cancel', async r => {
    state.posts.push({ path: 'cancel', body: null });
    state.runs = state.runs.map(x => ({ ...x, state: 'canceled', stage: null }));
    await r.fulfill(json(ok(state.runs[0])));
  });
  return state;
}

async function openDialog(page: Page) {
  await page.goto('/object/M42');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Stack', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /^Stack / });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('Stack', () => {
  test.beforeEach(async ({ page }) => { await mockAllRoutes(page); });

  test('an admin picks nights and stacks, and the dialog closes onto a progress line', async ({ page }) => {
    const state = await mockStacks(page, { stacks: [planned(), planned({ id: 'ir', filter: 'IRCUT', totalFrames: 140, shotFrames: 141 })] });
    const dialog = await openDialog(page);
    await expect(dialog.getByText('285 of 310 frames, 2h 22m')).toBeVisible();
    await expect(dialog.getByText('Flats: none found').first()).toBeVisible();
    await expect(dialog.getByText('Needs about 2.10 GB free while it works.')).toBeVisible();
    await dialog.getByRole('group', { name: /Nights/ }).getByRole('checkbox').last().click();
    await expect.poll(() => state.posts.filter(p => p.path === 'plan').at(-1)?.body).toEqual({ dates: ['2024-03-15'], combineGains: false });
    await dialog.getByRole('checkbox', { name: /IRCUT/ }).click();
    await dialog.getByRole('button', { name: 'Stronger' }).click();
    await dialog.getByRole('button', { name: 'Stack', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(state.posts.find(p => p.path === 'start')?.body).toEqual({ dates: ['2024-03-15'], stackIds: ['lp'], rejection: 'strict', combineGains: false });
    await expect(page.getByText(/^Stacking Feb 10, 2024 and Mar 15, 2024: aligning, 120 of 285$/)).toBeVisible();
    await expect(page.getByRole('progressbar', { name: /Stacking/ })).toHaveAttribute('aria-valuenow', '42');
  });

  test('explains what outlier rejection and each level does', async ({ page }) => {
    await mockStacks(page);
    const dialog = await openDialog(page);
    await dialog.getByText('Outlier rejection', { exact: true }).hover();
    const tip = page.getByRole('tooltip');
    await expect(tip).toContainText('Auto (3σ)');
    await expect(tip).toContainText('Stronger (2.5σ)');
    await expect(tip).toContainText('Off:');
  });

  test('combines gains into one stack when asked, and explains the setting', async ({ page }) => {
    const state = await mockStacks(page);
    await page.route('**/api/library/objects/M42/stacks/plan', async r => {
      const body = r.request().postDataJSON() as { combineGains?: boolean };
      state.posts.push({ path: 'plan', body });
      const stacks = body.combineGains
        ? [planned({ id: 'both', gain: null, gains: [126, 200], combineGains: true, totalFrames: 420, shotFrames: 450 })]
        : [planned({ id: 'g126', gain: 126, gains: [126] }), planned({ id: 'g200', gain: 200, gains: [200], totalFrames: 105, shotFrames: 120 })];
      return r.fulfill(json(ok({ stacks, unmeasured: 0, bytesFree: 100_000_000_000 })));
    });
    const dialog = await openDialog(page);
    await expect(dialog.getByText(/gain 126/)).toBeVisible();
    await expect(dialog.getByText(/gain 200/)).toBeVisible();

    await dialog.getByText('Combine gains', { exact: true }).hover();
    await expect(page.getByRole('tooltip')).toContainText('different gains into one stack');

    await dialog.getByRole('checkbox', { name: /Combine gains/ }).click();
    await expect.poll(() => state.posts.filter(p => p.path === 'plan').at(-1)?.body).toEqual({ dates: ['2024-02-10', '2024-03-15'], combineGains: true });
    await expect(dialog.getByText(/gains 126 \+ 200/)).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: /gains 126/ })).toBeVisible();

    await dialog.getByRole('button', { name: 'Stack', exact: true }).click();
    expect(state.posts.find(p => p.path === 'start')?.body).toEqual({ dates: ['2024-02-10', '2024-03-15'], stackIds: ['both'], rejection: 'auto', combineGains: true });
  });

  test('grays out Combine gains when there is only one gain to stack', async ({ page }) => {
    await mockStacks(page);
    const dialog = await openDialog(page);
    await expect(dialog.getByText(/gain 80/).first()).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: /Combine gains/ })).toBeDisabled();
  });

  test('a viewer sees the progress but no Stack or Cancel', async ({ page }) => {
    await mockViewerAuth(page);
    await mockStacks(page, { runs: [aRun()] });
    await page.goto('/object/M42');
    await expect(page.getByText(/aligning, 120 of 285/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
    await page.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Export for stacking' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Stack', exact: true })).toHaveCount(0);
  });

  test('a stack with fewer than 5 frames cannot be ticked and says why', async ({ page }) => {
    await mockStacks(page, { stacks: [planned({ totalFrames: 4, shotFrames: 9 })] });
    const dialog = await openDialog(page);
    await expect(dialog.getByText('Needs at least 5 frames.')).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: /LP/ })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Stack', exact: true })).toBeDisabled();
  });

  test('says so when the disk is too full, and does not start', async ({ page }) => {
    await mockStacks(page, { bytesFree: 1_000_000_000 });
    const dialog = await openDialog(page);
    await expect(dialog.getByText(/Not enough free space/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Stack', exact: true })).toBeDisabled();
  });

  test('Cancel asks nothing and stops the run', async ({ page }) => {
    const state = await mockStacks(page, { runs: [aRun(), aRun({ id: 'run-2', state: 'queued', stage: null, filter: 'IRCUT', specId: 'ir' })] });
    await page.goto('/object/M42');
    // Both are of the same nights, so the filter tells them apart.
    await expect(page.getByText(/^Stacking .+, LP: aligning/)).toBeVisible();
    await expect(page.getByText(/, IRCUT: waiting for another stack to finish/)).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).first().click();
    await expect.poll(() => state.posts.map(p => p.path)).toContain('cancel');
    await expect(page.getByText(/aligning/)).toHaveCount(0);
  });

  for (const view of ['nights', 'media']) {
    test(`a finished run shows the new picture without a reload (${view}), and its report lists frames left out`, async ({ page }) => {
      const state = await mockStacks(page, { runs: [aRun()] });
      await page.goto(`/object/M42?view=${view}`);
      await expect(page.getByText(/aligning, 120 of 285/)).toBeVisible();
      await expect(page.getByRole('button', { name: /Stacked by Nebulis/ })).toHaveCount(0);
      state.finished = true;
      state.runs = [finished()];
      await expect(page.getByRole('button', { name: /Stacked by Nebulis/ })).toBeVisible();
      // The line goes with the stack: the picture is the news.
      await expect(page.getByRole('region', { name: 'Stacks' })).toHaveCount(0);
      await page.getByRole('button', { name: /Stacked by Nebulis/ }).click();
      const made = page.getByRole('dialog', { name: 'How it was made' });
      await expect(made.getByText('283 of 285')).toBeVisible();
      await expect(made.getByText('Light_M42_0007.fit')).toBeVisible();
      await expect(made.getByText('Too few stars')).toBeVisible();
      await expect(made.getByText('Light_M42_0042.fit')).toBeVisible();
    });
  }

  test('a failed run says why in words and offers Stack again', async ({ page }) => {
    const gone = aRun({ state: 'failed', stage: null, error: { code: 'noSpace', detail: 'ENOSPC' }, finishedAt: new Date().toISOString() });
    await mockStacks(page, { runs: [gone] });
    await page.goto('/object/M42');
    await expect(page.getByText(/^Could not stack .+: the disk ran out of free space\.$/)).toBeVisible();
    await expect(page.getByText(/ENOSPC/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Stack again' }).click();
    await expect(page.getByRole('dialog', { name: /^Stack / })).toBeVisible();
  });

  test('frames that could not be read are the reason given, until it is dismissed', async ({ page }) => {
    const unread = aRun({
      state: 'failed', stage: null, finishedAt: new Date().toISOString(),
      error: { code: 'tooFewFrames', detail: '0 of 285', frames: { usable: 0, unreadable: 285, total: 285 } },
    });
    await mockStacks(page, { runs: [unread] });
    await page.goto('/object/M42');
    await expect(page.getByText(/^Could not stack .+: 285 frames could not be read\.$/)).toBeVisible();
    await page.getByRole('region', { name: 'Stacks' }).getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByRole('region', { name: 'Stacks' })).toHaveCount(0);
  });

  test('a stack made again hides the earlier failure', async ({ page }) => {
    const failed = aRun({ id: 'run-0', state: 'failed', stage: null, error: { code: 'noSpace', detail: null }, finishedAt: new Date().toISOString() });
    const state = await mockStacks(page, { runs: [finished(), failed] });
    state.finished = true;
    await page.goto('/object/M42?view=media');
    await expect(page.getByRole('button', { name: /Stacked by Nebulis/ })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Stacks' })).toHaveCount(0);
  });

  test('the object page does not count the stack as processed, but still shows it', async ({ page }) => {
    await mockStacks(page);
    const asked: string[] = [];
    await page.route('**/api/library/objects/M42/media**', r => {
      asked.push(new URL(r.request().url()).searchParams.get('stacks') ?? '');
      return r.fulfill(json(ok(media([mediaItem]))));
    });
    await page.goto('/object/M42?view=media');
    // No run is left to report on, so the badge is a label here rather than a button.
    await expect(page.getByText('Stacked by Nebulis')).toHaveCount(1);
    // The featured strip is for finished pictures.
    await expect(page.getByRole('region', { name: 'Your processed images' })).toHaveCount(0);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every(v => v === 'images')).toBe(true);
  });

  test('is on the night page too', async ({ page }) => {
    await mockStacks(page);
    const sub = { ...MOCK.sessionFiles[0], name: 'Light_M42_30.0s_LP_20240315-210000.fit', path: 'M42/Light_M42_30.0s_LP_20240315-210000.fit', fileType: 'sub' };
    await page.route('**/api/library/observations/**', r => r.fulfill(json(ok({ ...MOCK.observationDetail, files: [sub] }))));
    await page.goto('/observations/M42/2024-03-15');
    await page.getByRole('button', { name: /^Stack/ }).click();
    const dialog = page.getByRole('dialog', { name: /^Stack / });
    await expect(dialog.getByRole('group', { name: /Nights/ }).getByRole('checkbox', { checked: true })).toHaveCount(1);
  });

  test('the night page lists the stack with the images, as a picture that opens', async ({ page }) => {
    await mockStacks(page);
    const url = '/api/library/fits-thumbnail?size=preview&path=M42%2Fprocessed%2Fstack.fit';
    await page.route('**/api/library/objects/M42/sessions/*/processed-images', r => r.fulfill(json(ok([{ ...picture, thumbUrl: url, previewUrl: url }]))));
    await page.route('**/api/library/fits-thumbnail**', r => r.fulfill({
      contentType: 'image/png',
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
    }));
    await page.route('**/api/library/observations/**', r => r.fulfill(json(ok(MOCK.observationDetail))));
    await page.goto('/observations/M42/2024-03-15');
    await expect(page.getByRole('tab', { name: /^Processed/ })).toContainText('0');
    await page.getByRole('tab', { name: /^All/ }).click();
    const tile = page.getByRole('img', { name: picture.originalName });
    await expect(tile).toBeVisible();
    await expect(page.getByText('Stacked by Nebulis')).toBeVisible();
    // The hover actions lie over the picture, so the click is on the tile rather than on the image itself.
    await tile.click({ force: true });
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test.describe('from the Sub-frames tab', () => {
    const night = (review: 'keep' | null) => {
      const frames = ['00', '10'].map(s => {
        const name = `Light_M42_30.0s_LP_20240315-2100${s}.fit`, path = `M42/${name}`;
        return { path, name, timestamp: `20240315-2100${s}`, thumbUrl: null, downloadUrl: '/x', file: { ...MOCK.sessionFiles[0], name, path, fileType: 'sub' }, metrics: null, verdict: null, review, kept: true };
      });
      return { objectId: 'M42', date: '2024-03-15', frames, reference: null, measured: review ? 2 : 0, total: 2, pending: 0, failures: {} };
    };
    async function openTab(page: Page, review: 'keep' | null) {
      await mockStacks(page);
      await page.route('**/api/library/objects/M42/sessions/*/frame-analysis**', r => r.fulfill(json(ok(night(review)))));
      await page.route('**/api/library/observations/**', r => r.fulfill(json(ok({ ...MOCK.observationDetail, files: night(review).frames.map(f => f.file) }))));
      await page.goto('/observations/M42/2024-03-15');
      await page.getByRole('tab', { name: /Sub-frames/ }).click();
      await expect(page.locator('[data-frame-actions]').getByRole('button').first()).toBeVisible();
      return page.locator('[data-frame-actions]');
    }

    test('opens the dialog on that night once every frame is decided', async ({ page }) => {
      const actions = await openTab(page, 'keep');
      await actions.getByRole('button', { name: 'Stack', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: /^Stack / });
      await expect(dialog.getByRole('group', { name: /Nights/ }).getByRole('checkbox', { checked: true })).toHaveCount(1);
    });

    test('shows the progress inside the frame list, once, with the tabs staying put', async ({ page }) => {
      const actions = await openTab(page, 'keep');
      const tabs = page.getByRole('tablist', { name: 'Session files' });
      const where = () => tabs.evaluate(el => Math.round(el.getBoundingClientRect().top + window.scrollY));
      const start = await where();
      await actions.getByRole('button', { name: 'Stack', exact: true }).click();
      await page.getByRole('dialog', { name: /^Stack / }).getByRole('button', { name: 'Stack', exact: true }).click();
      const card = page.getByTestId('frame-review');
      await expect(card.getByText(/aligning, 120 of 285/)).toBeVisible();
      await expect(page.getByRole('region', { name: 'Stacks' })).toHaveCount(1);
      expect(await where()).toBe(start);
      // On the other tabs it is at the top of their content.
      await page.getByRole('tab', { name: /^All/ }).click();
      await expect(page.getByRole('region', { name: 'Stacks' }).getByText(/aligning, 120 of 285/)).toBeVisible();
      expect(await where()).toBe(start);
    });

    // Lining the stars up from frame to frame would remove the trails.
    for (const starTrails of [true, false]) {
      test(`${starTrails ? 'star trails offer neither Stack nor Export' : 'a nebula offers both'}, on the night page and in the object banner`, async ({ page }) => {
        const type = starTrails ? 'Star Trails' : 'Emission Nebula';
        await page.route('**/api/library/objects', r => r.fulfill(json(ok(MOCK.objects.map(o => (o.id === 'M42' ? { ...o, type } : o))))));
        await page.route('**/api/catalog/M42/info', r => r.fulfill(json(ok({ id: 'M42', name: 'M42', type }))));
        await page.route('**/api/library/objects/M42/frame-analysis/nights**', r => r.fulfill(json(ok({ nights: MOCK.sessions.map(m => ({ ...night('keep'), date: m.date })) }))));
        const actions = await openTab(page, 'keep');
        await expect(page.getByText(type).first()).toBeVisible();
        await expect(actions.getByRole('button', { name: 'Stack', exact: true })).toHaveCount(starTrails ? 0 : 1);
        await expect(page.getByRole('button', { name: /^(Stack( \d+ frames?)?|Export for stacking)$/ })).toHaveCount(starTrails ? 0 : 2);

        const reviewed = page.waitForResponse('**/frame-analysis/nights**');
        await page.goto('/object/M42?view=media');
        await reviewed;
        await expect(page.getByRole('button', { name: starTrails ? 'Add observation' : 'Export for stacking', exact: true }).first()).toBeVisible();
        await expect(page.getByRole('button', { name: 'Export for stacking' })).toHaveCount(starTrails ? 0 : 1);
      });
    }

    test('is not offered to a viewer', async ({ page }) => {
      await mockViewerAuth(page);
      const actions = await openTab(page, 'keep');
      await expect(actions.getByRole('button').first()).toBeVisible();
      await expect(actions.getByRole('button', { name: 'Stack', exact: true })).toHaveCount(0);
    });

    test('waits until the frames are decided', async ({ page }) => {
      const actions = await openTab(page, null);
      await expect(actions.getByRole('button').first()).toBeVisible();
      await expect(actions.getByRole('button', { name: 'Stack', exact: true })).toHaveCount(0);
    });
  });

  test('combining is shown as a percentage, not as a count of picture tiles', async ({ page }) => {
    await mockStacks(page, { runs: [aRun({ stage: 'stacking', done: 9, total: 510 })] });
    await page.goto('/object/M42');
    await expect(page.getByText(/^Stacking .+: combining, 1%$/)).toBeVisible();
  });

  test('the dialog fits a 390 px wide phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockStacks(page, { stacks: [planned({ rigLabel: 'Seestar S30 Pro (Reducer 0.75x)', panel: '2-3' }), planned({ id: 'ir', filter: 'IRCUT' })] });
    const dialog = await openDialog(page);
    await expect(dialog.getByText('285 of 310 frames, 2h 22m').first()).toBeVisible();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await dialog.evaluate(el => [...el.querySelectorAll('*')].filter(c => c.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).length)).toBe(0);
    await expect(dialog.getByRole('button', { name: 'Stack', exact: true })).toBeInViewport();
  });
});
