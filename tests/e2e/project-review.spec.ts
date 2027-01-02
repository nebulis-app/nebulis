import { test, expect, type Page } from '@playwright/test';
import { json, mockAdminAuth, mockAllRoutes, mockViewerAuth, ok, PROJECTS_API } from './fixtures/mocks';

/**
 * A project's Nights tab as one queue: what is left to decide over every night, and one pass through it in the viewer.
 * Two nights of M42: the newer has three flagged frames of six, the older two of four.
 */

const NEWER = '2026-11-23';
const OLDER = '2026-11-21';

interface NightState {
  total: number;
  flagged: number;
  /** Decisions by frame name. */
  reviews: Map<string, boolean>;
  measured?: number;
  graded?: boolean;
  unreadable?: boolean;
}

function frame(date: string, name: string, bad: boolean, review: boolean | undefined) {
  const path = `/data/library/M42/${date}/${name}`;
  return {
    path, name, timestamp: `${date.replace(/-/g, '')}-2100${name.slice(4, 6)}`, thumbUrl: null,
    downloadUrl: `/api/library/file?path=${encodeURIComponent(path)}`,
    file: { name, path, type: 'fits', size: 1, fileType: 'sub' },
    metrics: {
      width: 1080, height: 1920, starCount: 240, fwhm: 3.1, elongation: 1.1, orientation: 0,
      background: 900, noise: 12, gradient: 1, peakSNR: 30, streak: null, saturatedFraction: 0, ra: null, dec: null,
    },
    verdict: {
      score: bad ? 18 : 92,
      grade: bad ? 'bad' : 'good',
      flags: bad ? ['clouds'] : [],
      reasons: bad ? [{ flag: 'clouds', stars: 20, typical: 240, percentFewer: 92, brighterSky: false }] : [],
    },
    review: review === undefined ? null : review ? 'keep' : 'reject',
    kept: review ?? !bad,
  };
}

function report(date: string, night: NightState) {
  const frames = Array.from({ length: night.total }, (_, i) => {
    const name = `sub_${String(i).padStart(2, '0')}.fit`;
    return frame(date, name, i < night.flagged, night.reviews.get(`${date}/${name}`));
  });
  const measured = night.measured ?? night.total;
  return {
    objectId: 'M42', objectIds: ['M42'], date, frames: measured === 0 ? frames.map(f => ({ ...f, verdict: null, metrics: null })) : frames,
    reference: { stars: 240, fwhm: 3.1, elongation: 1.1, noise: 12, background: 900, weak: false },
    measured, total: night.total, pending: 0, failures: {}, graded: night.graded ?? true,
  };
}

const night = (date: string) => ({ date, included: true, subFrames: 12, exposureSec: 3600, filters: ['LP'], pictured: false });

const project = {
  id: 'p1', objectId: 'M42', objectName: 'Orion Nebula', name: 'Orion, winter', status: 'ready',
  finishedAt: null, includeNewNights: true, nights: [NEWER, OLDER], subFrames: 24, exposureSec: 7200,
  unstackedNights: 2, goal: null, pictureUrl: null, updatedAt: '2026-11-24T04:00:00.000Z', notes: '', finalImageId: null,
  objectNights: [night(NEWER), night(OLDER)], pictures: [],
};

interface Options {
  viewer?: boolean;
  newer?: Partial<NightState>;
  older?: Partial<NightState>;
  /** The all-nights route answers with no list at all, as an older server or a proxy page would. */
  noQueue?: boolean;
  /** Switched on by a test to make every later all-nights request fail. */
  queueDown?: boolean;
}

/** Serves the project and its frames from one state, so a decision shows in every answer after it. */
async function open(page: Page, options: Options = {}) {
  const nights: Record<string, NightState> = {
    [NEWER]: { total: 6, flagged: 3, reviews: new Map(), ...options.newer },
    [OLDER]: { total: 4, flagged: 2, reviews: new Map(), ...options.older },
  };
  const sent: { method: string; url: string; body: unknown }[] = [];
  const decide = (path: string, keep: boolean | null) => {
    const [date, name] = path.split('/').slice(-2);
    if (keep === null) nights[date].reviews.delete(`${date}/${name}`);
    else nights[date].reviews.set(`${date}/${name}`, keep);
  };

  await mockAllRoutes(page);
  // After mockAllRoutes, which also answers /api/auth/me.
  await (options.viewer ? mockViewerAuth : mockAdminAuth)(page);
  await page.route(PROJECTS_API, route => route.fulfill(json(ok(project))));
  await page.route('**/library/objects/M42/frame-analysis/nights**', route => {
    if (options.queueDown) return route.fulfill(json({ error: { code: 'X', message: 'nope' } }, 500));
    if (options.noQueue) return route.fulfill(json(ok({})));
    const dates = (new URL(route.request().url()).searchParams.get('dates') ?? '').split(',');
    return route.fulfill(json(ok({
      objectId: 'M42',
      nights: dates.map(date => {
        if (nights[date].unreadable) return { date, error: 'nope' };
        const r = report(date, nights[date]);
        return {
          date, total: r.total, measured: r.measured, pending: 0, failures: {}, graded: r.graded,
          frames: r.frames.map(f => ({ path: f.path, review: f.review, verdict: f.verdict })),
        };
      }),
    })));
  });
  for (const date of [NEWER, OLDER]) {
    await page.route(`**/library/objects/M42/sessions/${date}/frame-analysis**`, route => {
      const request = route.request();
      if (request.method() === 'POST') {
        sent.push({ method: 'POST', url: request.url(), body: null });
        return route.fulfill(json(ok({ queued: 0, pending: 0, total: nights[date].total })));
      }
      return route.fulfill(json(ok(report(date, nights[date]))));
    });
  }
  await page.route('**/library/frame-analysis/review', route => {
    const request = route.request();
    const body = request.postDataJSON() as { path?: string; keep?: boolean | null; decisions?: { path: string; keep: boolean | null }[] };
    sent.push({ method: request.method(), url: request.url(), body });
    const decisions = body.decisions ?? [{ path: body.path!, keep: body.keep! }];
    for (const d of decisions) decide(d.path, d.keep);
    return route.fulfill(json(ok(body.decisions ? { updated: decisions.map(d => d.path), failures: [], count: decisions.length } : decisions[0])));
  });

  await page.goto('/projects/p1');
  await expect(page.getByTestId(`project-night-${NEWER}`)).toBeVisible();
  return sent;
}

const row = (page: Page, date: string) => page.getByTestId(`project-night-${date}`);

test.describe('Review a project', () => {
  test('totals what is left across nights and opens the newest one', async ({ page }) => {
    await open(page);
    await expect(page.getByText('24 sub-frames · 5 to decide')).toBeVisible();
    await expect(row(page, NEWER).getByText('3 to decide')).toBeVisible();
    await expect(row(page, OLDER).getByText('2 to decide')).toBeVisible();

    await page.getByRole('button', { name: 'Review 5' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(row(page, NEWER).getByRole('button', { name: 'Hide frames' })).toHaveCount(1);
  });

  test('a viewer sees the counts and no Review button', async ({ page }) => {
    await open(page, { viewer: true });
    await expect(page.getByText('24 sub-frames · 5 to decide')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Review \d/ })).toHaveCount(0);
  });

  test('says nothing is left once every frame is decided', async ({ page }) => {
    await open(page, { newer: { flagged: 0 }, older: { flagged: 0 } });
    await expect(page.getByText('24 sub-frames · All reviewed')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Review \d/ })).toHaveCount(0);
  });

  /** Rejects frame `n` once the viewer shows it. */
  async function reject(page: Page, sent: { length: number }, n: number) {
    const before = sent.length;
    await expect(page.getByRole('dialog')).toContainText(`sub_0${n}.fit`);
    await page.keyboard.press('x');
    await expect.poll(() => sent.length).toBe(before + 1);
  }

  test('offers the next night when one is finished, and opens it', async ({ page }) => {
    const sent = await open(page);
    await page.getByRole('button', { name: 'Review 5' }).click();
    for (let i = 0; i < 3; i++) await reject(page, sent, i);

    await page.getByRole('button', { name: /Next night: .*21.*\(2 to decide\)/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(row(page, OLDER).getByRole('button', { name: 'Hide frames' })).toHaveCount(1);
    await expect(row(page, NEWER).getByRole('button', { name: 'Hide frames' })).toHaveCount(0);
  });

  test('closing the viewer part way opens no other night', async ({ page }) => {
    const sent = await open(page);
    await page.getByRole('button', { name: 'Review 5' }).click();
    await reject(page, sent, 0);
    await page.keyboard.press('Escape');

    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(row(page, OLDER).getByRole('button', { name: 'Hide frames' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Review 4' })).toBeVisible();
  });

  test('the last night offers no next night', async ({ page }) => {
    const sent = await open(page, { older: { flagged: 0 } });
    await page.getByRole('button', { name: 'Review 3' }).click();
    for (let i = 0; i < 3; i++) await reject(page, sent, i);

    await expect(page.getByRole('button', { name: 'Back to the frames' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Next night/ })).toHaveCount(0);
  });

  test('rejects the bad frames of every night, and undoes it', async ({ page }) => {
    const sent = await open(page);
    await page.getByRole('button', { name: 'Reject 5 bad' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reject 5 bad frames' }).click();
    await expect(page.getByText('5 bad frames rejected')).toBeVisible();
    const decisions = () => (sent.at(-1)?.body as { decisions: { path: string; keep: boolean | null }[] }).decisions;
    expect(decisions().map(d => d.keep)).toEqual([false, false, false, false, false]);
    await expect(page.getByText('24 sub-frames · All reviewed')).toBeVisible();

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('5 frames put back')).toBeVisible();
    expect(decisions().map(d => d.keep)).toEqual([null, null, null, null, null]);
  });

  test('offers to check nights that are not measured', async ({ page }) => {
    const sent = await open(page, { older: { flagged: 0, measured: 0 }, newer: { flagged: 0 } });
    await expect(page.getByText('1 night not checked yet')).toBeVisible();
    await expect(page.getByText('All reviewed')).toHaveCount(0);
    await page.getByRole('button', { name: 'Check frames' }).click();
    await expect.poll(() => sent.map(s => s.url)).toContainEqual(expect.stringContaining(`/sessions/${OLDER}/frame-analysis/measure`));
  });

  test('does not call ungraded frames decided', async ({ page }) => {
    await open(page, { newer: { flagged: 0, graded: false }, older: { flagged: 0, graded: false } });
    await expect(page.getByText('Star trail, Milky Way and meteor frames are not graded.')).toBeVisible();
    await expect(page.getByText('All reviewed')).toHaveCount(0);
  });

  test('says which nights could not be read', async ({ page }) => {
    await open(page, { newer: { flagged: 0 }, older: { unreadable: true } });
    await expect(page.getByText('1 night could not be read')).toBeVisible();
    await expect(page.getByText('All reviewed')).toHaveCount(0);
  });

  test('stops trusting old counts when a reload fails', async ({ page }) => {
    const options: Options = { newer: { flagged: 0 }, older: { flagged: 0 } };
    await open(page, options);
    await expect(page.getByText('All reviewed')).toBeVisible();

    options.queueDown = true;
    await page.getByRole('tab', { name: /Notes and files/ }).click();
    await page.getByRole('tab', { name: /^Nights/ }).click();

    await expect(page.getByText('2 nights could not be read')).toBeVisible();
    await expect(page.getByText('All reviewed')).toHaveCount(0);
  });

  test('an open night leaves the columns where they were, and the picture clear of the date', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    const time = row(page, OLDER).getByText('1h', { exact: false }).filter({ visible: true }).first();
    const before = (await time.boundingBox())!.x;
    const picture = (await row(page, OLDER).getByRole('link').boundingBox())!;
    const date = (await row(page, OLDER).getByText(/21/).first().boundingBox())!;
    expect(date.x).toBeGreaterThan(picture.x + picture.width);

    await row(page, NEWER).getByRole('button', { name: /^Review frames/ }).click();
    await expect(row(page, NEWER).locator('[data-frame-path]').first()).toBeVisible();
    expect((await time.boundingBox())!.x).toBe(before);
  });

  test('opens a night from anywhere on its row', async ({ page }) => {
    await open(page);
    await row(page, OLDER).click({ position: { x: 400, y: 20 } });
    await expect(row(page, OLDER).getByTestId('frame-review')).toBeVisible();
    await expect(row(page, OLDER).getByRole('button', { name: 'Hide frames' })).toHaveAttribute('aria-expanded', 'true');
  });

  test('lists every night together, one night at a time if wanted, and goes back', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Review all frames' }).click();
    const list = page.getByTestId('frame-review');
    const frames = list.locator('[data-frame-path]');

    // Opens on what is left to decide, over both nights.
    await expect(frames).toHaveCount(5);
    await list.getByRole('button', { name: /^All ?\d/ }).click();
    await expect(frames).toHaveCount(10);
    // Newest night first, as the page lists them, and in time order within it.
    await expect(frames.first()).toHaveAttribute('data-frame-path', new RegExp(`${NEWER}/sub_00`));
    await expect(frames.nth(6)).toHaveAttribute('data-frame-path', new RegExp(`${OLDER}/sub_00`));
    await expect(page.getByTestId('project-tonight')).toBeHidden();

    // Scores are each night's own, and the list says so once it mixes nights by them.
    await list.getByRole('columnheader', { name: 'Score' }).click();
    await expect(list.getByText(/scored against its own typical frame/)).toBeVisible();

    await list.getByRole('button', { name: 'Night: All nights' }).click();
    await page.getByRole('menuitemradio').nth(1).click();
    await expect(frames).toHaveCount(6);
    await expect(list.getByText(/scored against its own typical frame/)).toHaveCount(0);

    await page.goBack();
    await expect(row(page, NEWER)).toBeVisible();
    await expect(page).toHaveURL(/\/projects\/p1$/);
  });

  test('one pass through the combined list crosses nights', async ({ page }) => {
    const sent = await open(page);
    await page.getByRole('button', { name: 'Review all frames' }).click();
    // The header's own Review button, which here goes through every night.
    await page.getByRole('button', { name: 'Review 5' }).first().click();
    for (const n of [0, 1, 2, 0, 1]) await reject(page, sent, n);
    const nights = sent.map(s => (s.body as { path: string }).path.split('/').at(-2));
    expect(nights).toEqual([NEWER, NEWER, NEWER, OLDER, OLDER]);
  });

  test('a night\'s box ticks that night only, and the heading counts what was decided', async ({ page }) => {
    const sent = await open(page);
    await page.getByRole('button', { name: 'Review all frames' }).click();
    const heading = page.getByTestId(`frame-night-${OLDER}`);
    await page.getByTestId('frame-review').getByRole('button', { name: /^All ?\d/ }).click();
    await heading.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    await expect.poll(() => (sent.at(-1)?.body as { decisions?: { path: string }[] })?.decisions?.map(d => d.path.split('/').at(-2)))
      .toEqual([OLDER, OLDER, OLDER, OLDER]);
    await expect(heading).toContainText('Rejected 4');
  });

  test('rejects a selection from both nights in one go', async ({ page }) => {
    const sent = await open(page);
    await page.getByRole('button', { name: 'Review all frames' }).click();
    await page.getByRole('button', { name: 'Reject 5 bad' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reject 5 bad' }).click();
    await expect.poll(() => (sent.at(-1)?.body as { decisions?: unknown[] })?.decisions?.length).toBe(5);
    await expect(page.getByText('24 sub-frames on 2 nights · All reviewed')).toBeVisible();
  });

  test('works without the queue', async ({ page }) => {
    await open(page, { noQueue: true });
    await expect(row(page, OLDER)).toBeVisible();
    await expect(page.getByText(/to decide/)).toHaveCount(0);
  });
});
