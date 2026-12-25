import { test, expect, type Page } from '@playwright/test';
import { MOCK, mockAdminAuth, mockAllRoutes, mockViewerAuth, json, ok } from './fixtures/mocks';

/**
 * The object page's Subframes tab as a queue: one row per night, what each night has left to
 * decide, and a way into the night that needs it most.
 *
 * Two nights of M42 here. The newer has ten frames to decide and the older has none, so the index
 * has to say both things, add them up, and point at the newer one.
 */

const NIGHTS = ['2026-11-20', '2026-11-18'];

function stampOf(name: string): string {
  const n = Number(/\d+/.exec(name)?.[0] ?? 0);
  return `20261120-21${String(Math.floor(n / 60)).padStart(2, '0')}${String(n % 60).padStart(2, '0')}`;
}

function frame(name: string, bad: boolean) {
  const path = `/data/library/M42/${NIGHTS[0]}/${name}`;
  return {
    // A second apart down the night, in the telescope's own stamp, so the timeline has a night to draw.
    path, name, timestamp: stampOf(name), thumbUrl: null,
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
    review: null as 'keep' | 'reject' | null,
    kept: !bad,
  };
}

/**
 * `flagged` frames carry a finding and no decision, `decided` frames carry a finding that was
 * answered, so "nothing left to decide" can be built out of frames that actually had something.
 */
function report(o: { flagged?: number; decided?: number; total: number; measured?: number; pending?: number; objectIds?: string[] }) {
  const flagged = o.flagged ?? 0;
  const decided = o.decided ?? 0;
  const frames = Array.from({ length: o.total }, (_, i) => {
    const name = `sub_${String(i).padStart(3, '0')}.fit`;
    if (i < flagged) return frame(name, true);
    if (i < flagged + decided) return { ...frame(name, true), review: 'keep' as const };
    return frame(name, false);
  });
  return {
    objectId: 'M42', objectIds: o.objectIds ?? ['M42'], date: NIGHTS[0], frames,
    reference: { stars: 240, fwhm: 3.1, elongation: 1.1, noise: 12, background: 900, weak: false },
    measured: o.measured ?? o.total, total: o.total, pending: o.pending ?? 0, failures: {},
  };
}

const nightGroup = (date: string, frames: number) => ({
  key: date, label: date, date,
  telescope: { id: 'seestar-1', name: 'S30 Pro', color: '#f59e0b' },
  count: frames, subCount: frames, frames,
  exposure: '30.0s', integrationSec: frames * 30, integrationSource: 'subs' as const, pinned: false,
});

/** One sub-frame of a night, so the night's section (and its review) renders as it does with real files. */
const subItem = (date: string) => ({
  id: `sub-${date}`, kind: 'sub', objectId: 'M42', name: 'sub_000.fit', date,
  telescope: { id: 'seestar-1', name: 'S30 Pro', color: '#f59e0b' },
  exposure: '30.0s', filter: null, frameCount: 1, format: 'FITS', size: 1, capturedAt: `${date}T21:00:00`,
  isFavorite: false, previewable: true, path: `M42/${date}/sub_000.fit`, thumbUrl: null, previewUrl: null,
  downloadUrl: '', isImage: false, isFits: true, groupKey: date,
});

const media = {
  counts: { all: 8, processed: 0, telescope: 0, nights: 2, sub: 22, project: 0, video: 0 },
  nightCount: 2,
  facets: {
    telescopes: [{ id: 'seestar-1', name: 'S30 Pro', color: '#f59e0b', count: 22 }],
    filters: [],
    nights: [{ date: NIGHTS[0], count: 20 }, { date: NIGHTS[1], count: 2 }],
    formats: [],
  },
  groups: [nightGroup(NIGHTS[0], 20), nightGroup(NIGHTS[1], 2)],
  items: [],
  total: 22,
  nextOffset: null,
};

async function mockNight(page: Page, date: string, body: ReturnType<typeof report>) {
  await page.route(`**/api/library/objects/M42/sessions/${date}/frame-analysis**`, r =>
    r.fulfill(json(ok({ ...body, date }))));
}

async function openIndex(page: Page, opts: {
  newer?: ReturnType<typeof report>;
  older?: ReturnType<typeof report>;
  failNewer?: boolean;
} = {}) {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  // As the server does: a night filter leaves only that night's group (the facets still list every night).
  await page.route('**/api/library/objects/*/media**', r => {
    const night = new URL(r.request().url()).searchParams.get('night');
    // Totals describe the object whatever is filtered; counts follow the night picked.
    const oldest = new URL(r.request().url()).searchParams.get('sort') === 'oldest';
    return r.fulfill(json(ok(night
      ? {
        ...media,
        counts: { ...media.counts, all: 1, sub: media.groups.find(g => g.date === night)?.frames ?? 0 },
        totals: media.counts,
        groups: media.groups.filter(g => g.date === night),
        items: [subItem(night)],
      }
      : { ...media, totals: media.counts, groups: oldest ? [...media.groups].reverse() : media.groups })));
  });
  if (opts.failNewer) {
    await page.route(`**/api/library/objects/M42/sessions/${NIGHTS[0]}/frame-analysis**`, r =>
      r.fulfill(json({ error: { code: 'MEASURE_FAILED', message: 'nope' } }, 500)));
  } else {
    await mockNight(page, NIGHTS[0], opts.newer ?? report({ flagged: 10, total: 20 }));
  }
  await mockNight(page, NIGHTS[1], opts.older ?? report({ decided: 2, total: 2 }));
  // The night list's one call, answered as the server does: each night slimmed to path, decision and grade, and a
  // night that cannot be read reported on its own row.
  const byDate: Record<string, ReturnType<typeof report> | null> = {
    [NIGHTS[0]]: opts.failNewer ? null : opts.newer ?? report({ flagged: 10, total: 20 }),
    [NIGHTS[1]]: opts.older ?? report({ decided: 2, total: 2 }),
  };
  // Nights that hold sub-frames, so the banner can tell what the object needs next.
  await page.route('**/api/library/objects/M42/sessions', r => r.fulfill(json(ok(
    NIGHTS.map((date, i) => ({ ...MOCK.sessions[0], id: date, date, subFrameCount: i === 0 ? 20 : 2 })),
  ))));
  await page.route('**/api/library/objects/M42/frame-analysis/nights**', r => {
    const dates = (new URL(r.request().url()).searchParams.get('dates') ?? '').split(',');
    return r.fulfill(json(ok({
      objectId: 'M42',
      nights: dates.map(date => {
        const body = byDate[date];
        if (!body) return { date, error: 'nope' };
        return {
          date, total: body.total, measured: body.measured, pending: body.pending, failures: body.failures,
          frames: body.frames.map(f => ({ path: f.path, review: f.review, verdict: { grade: f.verdict.grade, flags: f.verdict.flags } })),
        };
      }),
    })));
  });
  await page.goto('/object/M42?view=media&tab=sub');
}

/** One row of the index, so a count can be attributed to the night it belongs to. */
const row = (page: Page, date: string) => page.getByRole('listitem').filter({ hasText: date });

/**
 * The banner's main button: it opens the night with the most left and counts what is waiting over every night. The
 * index below has no Review button of its own (the banner has the step, and each row has Open frames).
 */
const reviewButton = (page: Page) => page.getByRole('button', { name: /^Review \d+ frames?$/ }).first();

/** The index's own status line. The app shell keeps an empty live region of its own, outside the page. */
const indexStatus = (page: Page) => page.getByRole('main').getByRole('status');

/** To a night's page without starting a review: the banner's Review button opens the viewer over it. */
const openNight = (page: Page) => row(page, 'November 20').getByRole('button').first().click();

test.describe('Object page: the nights are the queue', () => {
  test('on a phone the banner keeps the next step on one row and puts Add observation in the menu', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openIndex(page);
    const banner = page.getByRole('main');
    const more = banner.getByRole('button', { name: 'More actions' }).first();
    await expect(reviewButton(page)).toBeVisible();
    await expect(banner.getByRole('button', { name: 'Add observation', exact: true })).toHaveCount(0);
    const centers = await Promise.all([reviewButton(page), banner.getByRole('button', { name: 'Share', exact: true }), more].map(async b => {
      const box = (await b.boundingBox())!;
      return box.y + box.height / 2;
    }));
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(2);
    await more.click();
    await expect(page.getByRole('menuitem', { name: 'Add observation', exact: true })).toBeVisible();
  });

  test('says how much each night has left, and where to start', async ({ page }) => {
    await openIndex(page);
    const header = indexStatus(page);
    await expect(header).toContainText('22 frames over 2 nights');
    await expect(header).toContainText('10 still need a decision');
    // Each count belongs to its own night, not just to the page.
    await expect(row(page, 'November 20')).toContainText('10 to decide · 10 bad');
    await expect(row(page, 'November 18')).toContainText('All decided');
    await expect(reviewButton(page)).toBeVisible();
    await expect(reviewButton(page)).toHaveText('Review 10 frames');
    // One Review button on this page, not two competing for the same step.
    await expect(page.getByRole('button', { name: /^Review Nov/ })).toHaveCount(0);
  });

  test('a night nobody measured is not called decided', async ({ page }) => {
    await openIndex(page, {
      newer: report({ total: 20, measured: 0 }),
      older: report({ total: 2, measured: 0 }),
    });
    await expect(row(page, 'November 20')).toContainText('Not measured');
    await expect(page.getByText('Every frame in 2 nights is decided')).toHaveCount(0);
    await expect(indexStatus(page)).toContainText('measured so far');
    await expect(reviewButton(page)).toHaveCount(0);
  });

  test('every finding answered is what makes it decided, not an empty night', async ({ page }) => {
    await openIndex(page, {
      newer: report({ decided: 20, total: 20 }),
      older: report({ decided: 2, total: 2 }),
    });
    await expect(indexStatus(page)).toContainText('Every frame in 2 nights is decided');
    await expect(row(page, 'November 20')).toContainText('All decided');
    await expect(reviewButton(page)).toHaveCount(0);
  });

  test('a night whose check fails says so, and the rest of the page still works', async ({ page }) => {
    await openIndex(page, { failNewer: true });
    await expect(row(page, 'November 20')).toContainText('Could not check');
    // The header settles rather than saying "checking" forever.
    await expect(indexStatus(page)).not.toContainText('Checking');
    // The night that answered is still usable, and can be opened.
    await expect(row(page, 'November 18')).toContainText('All decided');
    await row(page, 'November 18').getByRole('button').click();
    await expect(page).toHaveURL(new RegExp(`night=${NIGHTS[1]}`));
  });

  test('Review opens the night with the most left', async ({ page }) => {
    await openIndex(page);
    await reviewButton(page).click();
    await expect(page).toHaveURL(new RegExp(`night=${NIGHTS[0]}`));
    // Straight into the viewer on that night's queue, not only onto its page.
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('the night says where it sits in the object, and steps to the next one', async ({ page }) => {
    await openIndex(page);
    await openNight(page);
    await expect(page.getByText('Night 1 of 2')).toBeVisible();
    await page.getByRole('button', { name: 'Next night' }).click();
    await expect(page.getByText('Night 2 of 2')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`night=${NIGHTS[1]}`));
  });

  test('one night names itself instead of a filter chip, and carries the night page\'s tools', async ({ page }) => {
    // The night spans the object and its mosaic variant, so a night-wide delete has to reach both folders.
    await openIndex(page, { newer: report({ flagged: 10, total: 20, objectIds: ['M42', 'M42_mosaic'] }) });
    // After openIndex: a later route wins over its catch-all.
    const deleted: string[] = [];
    await page.route('**/api/library/objects/*/sessions/*/subframes', r => {
      if (r.request().method() !== 'DELETE') return r.fallback();
      deleted.push(new URL(r.request().url()).pathname);
      return r.fulfill(json(ok({ deleted: 1 })));
    });
    await openNight(page);
    await expect(page.getByRole('heading', { level: 3, name: /Nov 20, 2026/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Remove filter/ })).toHaveCount(0);
    // Sync is rare once a night is in, so it lives in the menu with the other fetch and download actions.
    await expect(page.getByRole('button', { name: 'Sync Subs' })).toHaveCount(0);

    // The menu closes on scroll, and the browser delivers a scroll event a frame late: bring the button into view and let
    // that event land before clicking, as a person scrolling to it would, or the click opens a menu the event then closes.
    const more = page.getByRole('button', { name: 'More frame actions' });
    await more.scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await more.click();
    await expect(page.getByRole('menuitem', { name: 'Download to stack (10)' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Download all frames (20)' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Sync from telescope' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Copy again from telescope' })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Delete all sub-frames…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete Sub-frames' }).click();
    await expect.poll(() => deleted.length).toBe(2);
    expect(deleted.sort()).toEqual([
      `/api/library/objects/M42/sessions/${NIGHTS[0]}/subframes`,
      `/api/library/objects/M42_mosaic/sessions/${NIGHTS[0]}/subframes`,
    ]);
  });

  test('the night belongs to the Subframes tab and is left behind with it', async ({ page }) => {
    await openIndex(page);
    await openNight(page);
    await expect(page).toHaveURL(new RegExp(`night=${NIGHTS[0]}`));
    await page.getByRole('tab', { name: /^All\b/ }).click();
    // Projects and the rest are not about one night, so no night filter follows the person out of the tab.
    await expect(page).not.toHaveURL(/night=/);
    await expect(page.getByRole('button', { name: /^Remove filter/ })).toHaveCount(0);
  });

  test('the tab badges describe the whole object while one night is open', async ({ page }) => {
    await openIndex(page);
    await expect(page.getByRole('tab', { name: /^Sub-frames\s*22/ })).toBeVisible();
    await reviewButton(page).click();
    await expect(page).toHaveURL(new RegExp(`night=${NIGHTS[0]}`));
    // The night has 20 frames; the badge is still the object's 22.
    await expect(page.getByRole('tab', { name: /^Sub-frames\s*22/ })).toBeVisible();
  });

  test('the banner\'s main button is the next step: review what is waiting, then export for stacking', async ({ page }) => {
    await openIndex(page);
    const review = page.getByRole('button', { name: 'Review 10 frames' }).first();
    await expect(review).toBeVisible();
    // Adding an observation steps down to a quiet action beside it.
    await expect(page.getByRole('button', { name: 'Add observation' })).toBeVisible();
    await review.click();
    await expect(page).toHaveURL(new RegExp(`tab=sub.*night=${NIGHTS[0]}|night=${NIGHTS[0]}.*tab=sub`));
  });

  test('once every frame is decided the banner offers the export', async ({ page }) => {
    await openIndex(page, { newer: report({ decided: 20, total: 20 }), older: report({ decided: 2, total: 2 }) });
    await expect(page.getByRole('button', { name: 'Export for stacking' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^Review \d+ frames/ })).toHaveCount(0);
  });

  test('the sub-frame view has no night details: it is for deciding frames', async ({ page }) => {
    await openIndex(page);
    await reviewButton(page).click();
    const heading = page.locator('section header').filter({ hasText: 'Fri, Nov 20, 2026' });
    await expect(heading.getByRole('button', { name: 'Review 10 frames' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Night details' })).toHaveCount(0);
  });

  test('the filters, Select and column header stay in view down a long night, and the map jumps', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 800 });
    // 40 frames to decide in a night of 120: the filter hides most of it, so a jump to the end has to widen it.
    await openIndex(page, { newer: report({ flagged: 40, total: 120 }) });
    await openNight(page);
    // Rows first: a scroll before the list has loaded is clamped to a short page.
    await expect(page.getByRole('checkbox', { name: 'Select sub_000.fit' })).toBeVisible();
    // Well down the list: past where the strip and the column header sit in the page.
    await page.evaluate(() => window.scrollTo({ top: 1100, behavior: 'instant' }));
    await page.waitForTimeout(300);

    const strip = page.getByTestId('frame-strip');
    const columns = page.getByTestId('frame-columns');
    // Pinned: still on screen far below where they sit in the page.
    await expect(strip).toBeInViewport();
    await expect(columns).toBeInViewport();
    await expect(page.getByRole('button', { name: /^To decide/ })).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Select', exact: true })).toBeInViewport();
    // Under the nav and the night heading, with the column header directly under the strip.
    const stripBox = await strip.boundingBox();
    const columnsBox = await columns.boundingBox();
    expect(stripBox!.y).toBeGreaterThan(100);
    expect(stripBox!.y).toBeLessThan(220);
    expect(Math.abs(columnsBox!.y - (stripBox!.y + stripBox!.height))).toBeLessThan(3);

    // The map: a click near the end of the night shows that frame, widening the filter that hid it.
    const map = page.getByTestId('frame-timeline');
    const box = await map.boundingBox();
    await page.mouse.click(box!.x + box!.width * 0.99, box!.y + box!.height / 2);
    await expect(page.getByRole('button', { name: /^All\s*120/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('checkbox', { name: 'Select sub_119.fit' })).toBeInViewport();
    // The frame it landed on is ringed for a moment, so the eye finds it.
    await expect(page.locator('li[data-frame-path$="sub_119.fit"], li[data-frame-path$="sub_118.fit"]').first()).toHaveClass(/ring-accent-400/);
  });

  test('a night has one row of controls: its heading holds the main actions, and the count only once', async ({ page }) => {
    await openIndex(page);
    await reviewButton(page).click();
    const heading = page.locator('section header').filter({ hasText: 'Fri, Nov 20, 2026' });
    // Review carries the count, so no "10 to decide" pill repeats it beside the button.
    await expect(heading.getByText('10 to decide')).toHaveCount(0);
    await expect(heading.getByRole('button', { name: 'Review 10 frames' })).toBeVisible();
    await expect(heading.getByRole('button', { name: 'Reject 10 bad frames' })).toBeVisible();
    await expect(heading.getByRole('button', { name: 'More frame actions' })).toBeVisible();
    // Nothing is said twice below it: no summary line (the filter buttons carry those counts) and no sentence of status.
    await expect(page.getByText(/bad · .* flagged · .* decided/)).toHaveCount(0);
    await expect(page.getByText('10 frames still need a decision')).toHaveCount(0);
  });

  test('once everything is decided the same row says so and offers Stack and the export', async ({ page }) => {
    await openIndex(page, { newer: report({ decided: 20, total: 20 }), older: report({ decided: 2, total: 2 }) });
    await page.goto(`/object/M42?view=media&tab=sub&night=${NIGHTS[0]}`);
    const heading = page.locator('section header').filter({ hasText: 'Fri, Nov 20, 2026' });
    await expect(heading.getByRole('status')).toHaveText('All decided');
    await expect(heading.getByRole('button', { name: 'Export for stacking' })).toBeVisible();
    // Stacking here comes first, on this night only.
    await heading.getByRole('button', { name: 'Stack', exact: true }).click();
    const nights = page.getByRole('dialog', { name: /^Stack / }).getByRole('group', { name: /Nights/ });
    await expect(nights.getByRole('checkbox', { checked: true })).toHaveCount(1);
  });

  test('on the object page the closing card also offers the export, which closes the viewer and opens it', async ({ page }) => {
    await openIndex(page, { newer: report({ flagged: 1, total: 1 }) });
    // One frame left; deciding it turns the night's report into a decided one.
    let decided = false;
    await page.route(`**/api/library/objects/M42/sessions/${NIGHTS[0]}/frame-analysis**`, r =>
      r.fulfill(json(ok({ ...(decided ? report({ decided: 1, total: 1 }) : report({ flagged: 1, total: 1 })), date: NIGHTS[0] }))));
    await page.route('**/api/library/frame-analysis/review', async r => {
      decided = true;
      await r.fulfill(json(ok(r.request().postDataJSON())));
    });
    // What the export dialog asks for once it is open (the stacking spec covers the plan itself).
    await page.route('**/api/library/objects/M42/stacking-export/plan', r => r.fulfill(json(ok({
      objectId: 'M42', nights: [NIGHTS[0]], includeNotKept: false, groups: [], unmeasuredByNight: {},
      totals: { lights: 0, excluded: 0, calibrationFrames: 0, bytes: 0, errors: 0, warnings: 0 },
    }))));
    await openNight(page);
    await page.locator('section header').filter({ hasText: 'Fri, Nov 20, 2026' }).getByRole('button', { name: 'Review 1 frame' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('k');
    const card = page.getByRole('group', { name: 'The only frame is decided' });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Export for stacking' }).click();
    // The viewer is gone and the export dialog is open on this night.
    await expect(page.getByRole('group', { name: 'The only frame is decided' })).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Export for stacking' })).toBeVisible();
  });

  test('an object with nothing left says so instead of offering a night', async ({ page }) => {
    await openIndex(page, { newer: report({ decided: 20, total: 20 }), older: report({ decided: 2, total: 2 }) });
    await expect(indexStatus(page)).toContainText('Every frame in 2 nights is decided');
    await expect(reviewButton(page)).toHaveCount(0);
  });
});

test.describe('Object page: rejecting the bad frames', () => {
  /** Records every decision the page sends, and answers as the server does. */
  async function mockReviews(page: Page) {
    const sent: Array<Array<{ path: string; keep: boolean | null }>> = [];
    await page.route('**/api/library/frame-analysis/review', async r => {
      const { decisions } = r.request().postDataJSON() as { decisions: Array<{ path: string; keep: boolean | null }> };
      sent.push(decisions);
      await r.fulfill(json(ok({ updated: decisions.map(d => d.path), failures: [], count: decisions.length })));
    });
    return sent;
  }

  test('Reject all asks first, rejects every undecided bad frame in one request, and can be undone', async ({ page }) => {
    await openIndex(page);
    // After the page's own mocks: the last route registered answers first.
    const sent = await mockReviews(page);
    await page.getByRole('button', { name: 'Reject all 10 bad frames' }).click();
    // Nothing is sent until the person confirms.
    expect(sent).toEqual([]);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Nothing is deleted');
    await dialog.getByRole('button', { name: 'Reject 10 bad frames' }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toHaveLength(10);
    expect(sent[0]!.every(d => d.keep === false)).toBe(true);
    const status = page.getByRole('status').filter({ hasText: '10 bad frames rejected' });
    await expect(status).toBeVisible();
    await status.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1]).toHaveLength(10);
    expect(sent[1]!.every(d => d.keep === null)).toBe(true);
    await expect(page.getByRole('status').filter({ hasText: '10 frames put back' })).toBeVisible();
  });

  test('a night row rejects only its own bad frames', async ({ page }) => {
    await openIndex(page);
    // After the page's own mocks: the last route registered answers first.
    const sent = await mockReviews(page);
    await row(page, 'November 20').getByRole('button', { name: 'Reject 10 bad' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reject 10 bad frames' }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]!.every(d => d.path.includes(NIGHTS[0]!))).toBe(true);
    // A night with nothing bad and undecided offers nothing to reject.
    await expect(row(page, 'November 18').getByRole('button', { name: /^Reject/ })).toHaveCount(0);
  });

  test('a viewer is not offered it', async ({ page }) => {
    await openIndex(page);
    // The admin sees it; once the session is a viewer's, the same page does not.
    await expect(page.getByRole('button', { name: 'Reject all 10 bad frames' })).toBeVisible();
    await mockViewerAuth(page);
    await page.reload();
    await expect(page.getByRole('status').filter({ hasText: '10 still need a decision' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Reject/ })).toHaveCount(0);
  });

  test('Subframes offers no View or Filters: they do nothing for the review', async ({ page }) => {
    await openIndex(page);
    await expect(page.getByRole('button', { name: 'Add image' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'View', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Filters', exact: true })).toHaveCount(0);
    // The other tabs keep them: they are grids of files, where grouping, sorting and filtering mean something.
    await page.getByRole('tab', { name: /^All\b/ }).click();
    await expect(page.getByRole('button', { name: 'View', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Filters', exact: true })).toBeVisible();
  });

  test('a setting from another tab, or a link, does not change what the Subframes tab counts', async ({ page }) => {
    await openIndex(page);
    // After the page's own mocks, which answer second: the last route registered is asked first.
    const asked: string[] = [];
    await page.route('**/api/library/objects/*/media**', r => { asked.push(r.request().url()); return r.fallback(); });
    await page.goto('/object/M42?view=media&tab=sub&scope=seestar-1&filter=LP&fav=1&group=telescope');
    await expect(page.getByRole('status').filter({ hasText: '22 frames over 2 nights' })).toBeVisible();
    // No filter chip, and the request carried none of it.
    await expect(page.getByRole('button', { name: /^Remove filter/ })).toHaveCount(0);
    expect(asked.length).toBeGreaterThan(0);
    const last = new URL(asked[asked.length - 1]!);
    for (const key of ['telescope', 'filter', 'format', 'favorites']) expect(last.searchParams.has(key)).toBe(false);
    expect(last.searchParams.get('group')).toBe('night');
  });

  test('the nights can be listed oldest first, and the stepper counts them the same way', async ({ page }) => {
    await openIndex(page);
    const rows = page.getByRole('listitem').filter({ hasText: /November/ });
    await expect(rows.first()).toContainText('November 20');
    await page.getByRole('button', { name: 'Newest first' }).click();
    await expect(page.getByRole('button', { name: 'Oldest first' })).toBeVisible();
    await expect(page).toHaveURL(/sort=oldest/);
    await expect(rows.first()).toContainText('November 18');
    await rows.first().getByRole('button').click();
    await expect(page.getByText('Night 1 of 2')).toBeVisible();
  });
});
