import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockViewerAuth, MOCK, json, ok } from './fixtures/mocks';

/**
 * A night's Sub-frames review: one list, on the night page and on the object page, showing every raw
 * frame with its score, its grade and the person's own say over it.
 *
 * The list opens on the queue (`To decide`) rather than on all 173 frames, because the reason a
 * person opens it is to clear what is left. The counts on the filter buttons are the summary, and a
 * night only reads as decided once it has been measured.
 */

const base = MOCK.sessionFiles.find(f => f.fileType === 'sub')!;
const file = (n: number) => ({
  ...base, name: `sub_00${n}.fit`, path: `/data/library/M42/2024-03-15/sub_00${n}.fit`,
  downloadUrl: `/api/library/file?path=/data/library/M42/2024-03-15/sub_00${n}.fit`,
  timestamp: `2024-03-15T21:0${n}:00Z`,
});

const metrics = { width: 1080, height: 1920, starCount: 240, fwhm: 3.1, elongation: 1.1, orientation: 0, background: 900, noise: 12, gradient: 1, peakSNR: 30, streak: null, saturatedFraction: 0, ra: null, dec: null };
const good = { score: 92, grade: 'good' as const, flags: [] as string[], reasons: [] as unknown[] };
const bad = {
  score: 18, grade: 'bad' as const, flags: ['clouds'],
  reasons: [{ flag: 'clouds', stars: 20, typical: 240, percentFewer: 92, brighterSky: false }],
};

function row(n: number, verdict: typeof good | typeof bad, review: 'keep' | 'reject' | null, kept: boolean) {
  const f = file(n);
  return {
    path: f.path, name: f.name, timestamp: f.timestamp, thumbUrl: null, downloadUrl: f.downloadUrl, file: f,
    metrics, verdict, review, kept,
  };
}

function makeReport() {
  return {
    objectId: 'M42', date: '2024-03-15',
    // Frame 1 is good and decided by nothing, frame 2 is bad (clouds) and undecided, frame 3 is good
    // and the person rejected it. So: one frame to decide, one decision made.
    frames: [row(1, good, null, true), row(2, bad, null, false), row(3, good, 'reject', false)],
    reference: { stars: 240, fwhm: 3.1, elongation: 1.1, noise: 12, background: 900, weak: false },
    measured: 3, total: 3, pending: 0, failures: {},
  };
}

async function mockFrames(
  page: Page,
  failReview?: (body: { path: string; keep: boolean | null }) => boolean,
  reportOverride?: Partial<ReturnType<typeof makeReport>>,
) {
  const reviews: { path: string; keep: boolean | null }[] = [];
  const report = { ...makeReport(), ...reportOverride };
  const subs = [file(1), file(2), file(3)];
  await page.route('**/api/library/observations/**', r =>
    r.fulfill(json(ok({ ...MOCK.observationDetail, files: subs, subFiles: subs }))));
  // Any night of this object answers the same report, so the second-night test can navigate.
  await page.route('**/api/library/objects/M42/sessions/*/frame-analysis', r => r.fulfill(json(ok(report))));
  await page.route('**/api/library/objects/M42/sessions/2024-03-15/frame-analysis/measure', r =>
    r.fulfill(json(ok({ queued: 0, pending: 0, total: 3 }))));
  await page.route('**/api/library/objects/M42/sessions/2024-03-15/frame-analysis.csv', r =>
    r.fulfill({
      status: 200, contentType: 'text/csv',
      body: 'file,score,grade,accepted\nsub_001.fit,92,good,1\nsub_002.fit,18,bad,0\nsub_003.fit,92,good,0\n',
    }));
  /** Apply one decision to the report the next fetch will answer with, and record it. */
  const apply = (body: { path: string; keep: boolean | null }) => {
    reviews.push(body);
    const frame = report.frames.find(f => f.path === body.path);
    if (frame) {
      frame.review = body.keep === null ? null : body.keep ? 'keep' : 'reject';
      frame.kept = frame.review ? frame.review === 'keep' : frame.verdict?.grade !== 'bad';
    }
  };
  // One frame at a time (the viewer).
  await page.route('**/api/library/frame-analysis/retry', r =>
    r.fulfill(json(ok({ path: (r.request().postDataJSON() as { path: string }).path, queued: true }))));
  await page.route('**/api/library/frame-analysis/review', async r => {
    const body = r.request().postDataJSON() as { path: string; keep: boolean | null };
    if (failReview?.(body)) {
      await r.fulfill(json({ ok: false, error: { code: 'REVIEW_FAILED', message: 'Nope' } }, 500));
      return;
    }
    apply(body);
    await r.fulfill(json(ok(body)));
  });
  // A whole selection (the action bar). Same path, one POST.
  await page.route('**/api/library/frame-analysis/review', async r => {
    if (r.request().method() !== 'POST') { await r.fallback(); return; }
    const body = r.request().postDataJSON() as { decisions: Array<{ path: string; keep: boolean | null }> };
    const refused = body.decisions.filter(d => failReview?.(d));
    const accepted = body.decisions.filter(d => !refused.includes(d));
    for (const d of accepted) apply(d);
    await r.fulfill(json(ok({
      updated: accepted.map(d => d.path),
      failures: refused.map(d => ({ path: d.path, message: 'Nope' })),
      count: accepted.length,
    })));
  });
  return { reviews, report };
}

/** Opens the Subframes tab and waits for the review list rather than for a particular row. */
async function openSubframes(page: Page) {
  await page.goto('/observations/M42/2024-03-15');
  await page.getByRole('tab', { name: /sub-?frames/i }).or(page.getByRole('button', { name: /sub-?frames/i })).first().click();
  await expect(page.getByRole('status').filter({ hasText: /needs? a decision|frames decided|Checking/ })).toBeVisible();
}

const queue = (page: Page) =>
  page.getByRole('status').filter({ hasText: /needs? a decision|frames decided|Checking/ });

test.describe('Sub-frames review: the queue', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  test('opens on what is left to decide, not on the whole night', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await expect(queue(page)).toHaveText('1 frame still needs a decision');
    // Only the bad, undecided frame is in the queue.
    await expect(page.getByRole('checkbox', { name: 'Select sub_002.fit' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Select sub_001.fit' })).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: 'Select sub_003.fit' })).toHaveCount(0);
  });

  test('the filter buttons carry the counts, so they are also the summary', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await expect(page.getByRole('button', { name: /^To decide\s*1$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Bad\s*1$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Flagged\s*1$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Kept\s*0$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Rejected\s*1$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^All\s*3$/ })).toBeVisible();
    // The counts are on the buttons themselves; there is no second line saying them again.
    await expect(page.getByText('1 bad · 1 flagged · 1 decided')).toHaveCount(0);
  });

  test('shows the frame every frame is judged against', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    // One hover away, not a sentence on the page: the icon next to the filters carries it.
    const sentence = /A typical frame this night: 240 stars/;
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.locator('[aria-describedby]').filter({ has: page.locator('svg') }).first().hover();
    await expect(page.getByRole('tooltip')).toContainText(sentence);
  });

  test('All shows the whole night, and the rejected frame keeps its decision', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: /^All\s*3$/ }).click();
    await expect(page.getByRole('checkbox', { name: 'Select sub_001.fit' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Select sub_003.fit' })).toBeVisible();
    await expect(page.getByText('Rejected', { exact: true })).toBeVisible();
  });

  test('Rejected shows exactly the frames the person turned down', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: /^Rejected\s*1$/ }).click();
    await expect(page.getByRole('checkbox', { name: 'Select sub_003.fit' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Select sub_002.fit' })).toHaveCount(0);
  });

  test('a night that finishes being decided moves to the whole night, not an empty list', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('checkbox', { name: 'Select sub_002.fit' }).check();
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    // sub_002 is graded bad, so keeping it asks first.
    await page.getByRole('dialog').getByRole('button', { name: 'Keep anyway' }).click();
    await expect(queue(page)).toHaveText('All 3 frames decided');
    await expect(page.getByRole('checkbox', { name: 'Select sub_001.fit' })).toBeVisible();
    await expect(page.getByText('Nothing left in this set.')).toHaveCount(0);
  });

  test('a night opens on the whole night when nothing is left to decide', async ({ page }) => {
    await mockFrames(page, undefined, { frames: [row(1, good, null, true), row(2, bad, 'reject', false), row(3, good, 'reject', false)] });
    await openSubframes(page);
    await expect(page.getByRole('button', { name: /^All\s*3$/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('checkbox', { name: 'Select sub_001.fit' })).toBeVisible();
  });

  test('picking the empty queue yourself shows it empty, and offers the whole night', async ({ page }) => {
    await mockFrames(page, undefined, { frames: [row(1, good, null, true), row(2, bad, 'reject', false), row(3, good, 'reject', false)] });
    await openSubframes(page);
    await page.getByRole('button', { name: /^To decide\s*0$/ }).click();
    await expect(page.getByText('Nothing left in this set.')).toBeVisible();
    await page.getByRole('button', { name: 'Show all 3 frames' }).click();
    await expect(page.getByRole('checkbox', { name: 'Select sub_001.fit' })).toBeVisible();
  });

  test('a night still being measured never reads as decided', async ({ page }) => {
    await mockFrames(page, undefined, { measured: 1, total: 3, pending: 2 });
    await openSubframes(page);
    await expect(queue(page)).toHaveText('Checking 1 of 3 frames');
    await expect(queue(page)).not.toContainText('decided');
  });

  test('an unreadable frame does not hold the night open forever', async ({ page }) => {
    await mockFrames(page, undefined, {
      measured: 2, total: 3, pending: 0,
      failures: { '/data/library/M42/2024-03-15/sub_001.fit': 'not a FITS file' },
    });
    await openSubframes(page);
    // Two measured plus the one known unreadable frame is the whole night.
    await expect(queue(page)).toHaveText('1 frame still needs a decision');
  });

  test('moving to another night starts the list clean', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: /^All\s*3$/ }).click();
    await page.getByRole('checkbox', { name: 'Select sub_001.fit' }).check();
    // Another night of the same object reuses the page, so the filter, the selection and the
    // viewer position must not carry over: a bulk action would otherwise hit the night you left.
    await page.goto('/observations/M42/2024-03-16');
    await page.getByRole('tab', { name: /sub-?frames/i }).or(page.getByRole('button', { name: /sub-?frames/i })).first().click();
    await expect(queue(page)).toBeVisible();
    await expect(page.getByRole('button', { name: /^To decide\s*1$/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/frame selected|frames selected/)).toHaveCount(0);
  });

  test('the second list and its popup are gone', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await expect(page.getByText('Frame Quality')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Review sub-frames' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Analyze Frames' })).toHaveCount(0);
  });
});

test.describe('Sub-frames review: keep and reject', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  test('the actions appear only once something is selected', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    const bar = page.getByRole('toolbar', { name: 'Frame actions' });
    await expect(bar).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'Select sub_002.fit' }).check();
    await expect(bar).toBeVisible();
    for (const name of ['Keep', 'Reject', 'Follow grade', 'Delete…', 'Clear']) {
      await expect(bar.getByRole('button', { name, exact: true })).toBeEnabled();
    }
  });

  test('the Select menu picks the bad frames, with the count on the item', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: 'Select' }).click();
    const item = page.getByRole('menuitem', { name: /^Bad/ });
    await expect(item).toContainText('1');
    await item.click();
    await expect(page.getByRole('checkbox', { name: 'Select sub_002.fit' })).toBeChecked();
    await expect(page.getByRole('toolbar', { name: 'Frame actions' })).toContainText('1 frame selected');
  });

  test('the Select menu picks every frame carrying a flag', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: 'Select' }).click();
    await page.getByRole('menuitem', { name: /Clouds/ }).click();
    await expect(page.getByRole('checkbox', { name: 'Select sub_002.fit' })).toBeChecked();
  });

  test('the Select menu picks every frame not rejected, decided or not', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: /^All\s*3$/ }).click();
    await page.getByRole('button', { name: 'Select' }).click();
    const item = page.getByRole('menuitem', { name: /^Not rejected/ });
    await expect(item).toContainText('2');
    await item.click();
    await expect(page.getByRole('checkbox', { name: 'Select sub_001.fit' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Select sub_002.fit' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Select sub_003.fit' })).not.toBeChecked();
  });

  test('Shift + click ticks every frame from the last one clicked, and unticks them the same way', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: /^All\s*3$/ }).click();
    const box = (n: number) => page.getByRole('checkbox', { name: `Select sub_00${n}.fit` });
    await box(1).click();
    await box(3).click({ modifiers: ['Shift'] });
    for (const n of [1, 2, 3]) await expect(box(n)).toBeChecked();
    await expect(page.getByRole('toolbar', { name: 'Frame actions' })).toContainText('3 frames selected');
    await box(2).click();
    await expect(box(2)).not.toBeChecked();
    await box(1).click({ modifiers: ['Shift'] });
    for (const n of [1, 2]) await expect(box(n)).not.toBeChecked();
    await expect(box(3)).toBeChecked();
  });

  test('Keep keeps the selected frame, whatever its grade', async ({ page }) => {
    const { reviews } = await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('checkbox', { name: 'Select sub_002.fit' }).check();
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Keep anyway' }).click();
    await expect.poll(() => reviews.length).toBe(1);
    expect(reviews).toEqual([{ path: '/data/library/M42/2024-03-15/sub_002.fit', keep: true }]);
    await expect(queue(page)).toHaveText('All 3 frames decided');
    // The row left the queue, and the night moved to the whole list, where the decision is shown.
    await expect(page.getByText('Kept', { exact: true })).toBeVisible();
  });

  test('keeping a frame graded bad asks first, and Cancel leaves it undecided', async ({ page }) => {
    const { reviews } = await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('checkbox', { name: 'Select sub_002.fit' }).check();
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Keep 1 frame graded bad?');
    await expect(dialog).toContainText('1 of the 1 selected frames is graded bad');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect(reviews).toHaveLength(0);
    await expect(queue(page)).toHaveText('1 frame still needs a decision');
  });

  test('keeping frames that are not graded bad does not ask', async ({ page }) => {
    const { reviews } = await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: /^All\s*3$/ }).click();
    await page.getByRole('checkbox', { name: 'Select sub_001.fit' }).check();
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await expect.poll(() => reviews.length).toBe(1);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a decision that fails keeps the frame selected and says what happened', async ({ page }) => {
    await mockFrames(page, body => body.path.endsWith('sub_002.fit'));
    await openSubframes(page);
    await page.getByRole('checkbox', { name: 'Select sub_002.fit' }).check();
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Keep anyway' }).click();
    await expect(page.getByRole('status').filter({ hasText: '1 of 1 frames could not be marked' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Select sub_002.fit' })).toBeChecked();
    // The night is not reported as decided when the decision did not save.
    await expect(queue(page)).toHaveText('1 frame still needs a decision');
  });

  test('Reject rejects the selected frame', async ({ page }) => {
    const { reviews } = await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('checkbox', { name: 'Select sub_002.fit' }).check();
    await page.getByRole('button', { name: 'Reject', exact: true }).click();
    await expect.poll(() => reviews).toEqual([{ path: '/data/library/M42/2024-03-15/sub_002.fit', keep: false }]);
  });

  test('Follow grade hands the frame back to its grade', async ({ page }) => {
    const { reviews } = await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: /^Rejected\s*1$/ }).click();
    await page.getByRole('checkbox', { name: 'Select sub_003.fit' }).check();
    await page.getByRole('button', { name: 'Follow grade' }).click();
    await expect.poll(() => reviews).toEqual([{ path: '/data/library/M42/2024-03-15/sub_003.fit', keep: null }]);
  });
});

test.describe('Sub-frames review: the viewer decides', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  /** Two frames in the queue, so "decide and advance" has somewhere to go. */
  const twoQueued = () => {
    const first = row(1, bad, null, false);
    const second = { ...row(2, bad, null, false), verdict: { ...bad, score: 30 }, name: 'sub_002.fit' };
    return { frames: [first, second], total: 2, measured: 2 };
  };

  const openFirstFrame = async (page: Page) => {
    await page.getByRole('button', { name: 'Open frame sub_001.fit' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    return dialog;
  };

  test('the header carries the verdict, and the chip tells the reason', async ({ page }) => {
    await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    await expect(dialog).toContainText('18');
    await expect(dialog).toContainText('Bad');
    // The reason sentence, not just the numbers behind it.
    const tip = page.getByRole('tooltip');
    await expect(tip).toHaveCount(0);
    await dialog.getByText('Clouds', { exact: true }).hover();
    await expect(tip).toContainText('against about 240');
  });

  test('K keeps the frame and moves to the next one', async ({ page }) => {
    const { reviews } = await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    await page.keyboard.press('k');
    await expect.poll(() => reviews).toEqual([{ path: '/data/library/M42/2024-03-15/sub_001.fit', keep: true }]);
    // The next frame is on screen, and the counter says so.
    await expect(dialog).toContainText('2');
    await expect(dialog).toContainText('sub_002.fit');
  });

  test('Shift+X rejects and stays on the frame', async ({ page }) => {
    const { reviews } = await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    await page.keyboard.press('Shift+X');
    await expect.poll(() => reviews).toEqual([{ path: '/data/library/M42/2024-03-15/sub_001.fit', keep: false }]);
    await expect(dialog).toContainText('sub_001.fit');
    // The decision shows on the frame it was made on.
    await expect(dialog).toContainText('Rejected');
  });

  test('Z puts the last decision back', async ({ page }) => {
    const { reviews } = await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    await page.keyboard.press('Shift+K');
    await expect(dialog).toContainText('Kept');
    await page.keyboard.press('z');
    await expect.poll(() => reviews.at(-1)).toEqual({ path: '/data/library/M42/2024-03-15/sub_001.fit', keep: null });
    await expect(dialog).not.toContainText('Kept');
  });

  test('Delete hands the frame to the one delete dialog', async ({ page }) => {
    await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    await openFirstFrame(page);
    await page.keyboard.press('Delete');
    await expect(page.getByRole('dialog', { name: 'Delete 1 frame?' })).toBeVisible();
    // The viewer is gone, so there is exactly one dialog asking.
    await expect(page.getByRole('dialog')).toHaveCount(1);
  });

  test('Shift+K keeps the frame and stays on it', async ({ page }) => {
    const { reviews } = await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    await page.keyboard.press('Shift+K');
    await expect.poll(() => reviews).toEqual([{ path: '/data/library/M42/2024-03-15/sub_001.fit', keep: true }]);
    await expect(dialog).toContainText('sub_001.fit');
    await expect(dialog).toContainText('Kept');
  });

  test('Space belongs to a focused control, and pages when nothing has focus', async ({ page }) => {
    const { reviews } = await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    // A focused button owns Space: it activates the button, it does not page the viewer. That is
    // the platform's own convention and the only keyboard way to press a control.
    await dialog.getByRole('button', { name: 'Reject' }).focus();
    await page.keyboard.press(' ');
    await expect.poll(() => reviews).toEqual([{ path: '/data/library/M42/2024-03-15/sub_001.fit', keep: false }]);
    await expect(dialog).toContainText('sub_001.fit');
    // With no control focused, Space is "next".
    await page.keyboard.press('Tab');
    await dialog.getByRole('button', { name: 'Reject' }).blur().catch(() => undefined);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press(' ');
    await expect(dialog).toContainText('sub_002.fit');
  });

  test('a decision the server refuses stays on the frame and says so', async ({ page }) => {
    await mockFrames(page, body => body.path.endsWith('sub_001.fit'), twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    await page.keyboard.press('k');
    await expect(dialog).toContainText('sub_001.fit');
    await expect(dialog).toContainText('Could not save that decision.');
  });

  test('Follow grade takes the decision back', async ({ page }) => {
    const { reviews } = await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    await page.keyboard.press('Shift+K');
    await expect(dialog).toContainText('Kept');
    await dialog.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Follow grade' }).click();
    await expect.poll(() => reviews.at(-1)).toEqual({ path: '/data/library/M42/2024-03-15/sub_001.fit', keep: null });
  });

  test('a frame that was never measured still says so', async ({ page }) => {
    const unmeasured = { ...row(1, bad, null, false), verdict: null, metrics: null };
    await mockFrames(page, undefined, { frames: [unmeasured], total: 1, measured: 0 });
    await openSubframes(page);
    await page.getByRole('button', { name: /^All\s*1$/ }).click();
    await page.getByRole('button', { name: 'Open frame sub_001.fit' }).click();
    await expect(page.getByRole('dialog')).toContainText('Not measured');
  });

  test('clearing the queue says so in the viewer', async ({ page }) => {
    await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    await page.keyboard.press('Shift+K');
    await page.keyboard.press('k');
    await expect(dialog).toContainText('sub_002.fit');
    await page.keyboard.press('Shift+X');
    await expect(dialog).toContainText('Nothing left to decide.');
  });

  test('the last decision shows what the night came to, and one click goes back', async ({ page }) => {
    await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    await page.keyboard.press('Shift+K');
    await page.keyboard.press('k');
    await expect(dialog).toContainText('sub_002.fit');
    await expect(page.getByRole('group', { name: /frames decided/ })).toHaveCount(0);
    await page.keyboard.press('Shift+X');
    const card = page.getByRole('group', { name: 'All 2 frames decided' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('1 kept · 1 rejected');
    // The kept frame was graded bad, so the card says it is going into the stack.
    await expect(card).toContainText('1 frame graded bad is marked keep.');
    // Focus is on the way back, so Enter is all it takes.
    await expect(card.getByRole('button', { name: 'Back to the frames' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('Keep looking puts the card away and stays on the frame', async ({ page }) => {
    await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    await page.keyboard.press('Shift+K');
    await page.keyboard.press('k');
    await page.keyboard.press('Shift+X');
    const card = page.getByRole('group', { name: 'All 2 frames decided' });
    await card.getByRole('button', { name: 'Keep looking' }).click();
    await expect(card).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('sub_002.fit');
  });

  test('undoing the last decision takes the card away', async ({ page }) => {
    await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    await openFirstFrame(page);
    await page.keyboard.press('Shift+K');
    await page.keyboard.press('k');
    await page.keyboard.press('Shift+X');
    await expect(page.getByRole('group', { name: 'All 2 frames decided' })).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Keep looking' }).click();
    await page.keyboard.press('z');
    await expect(page.getByRole('group', { name: /frames decided/ })).toHaveCount(0);
  });

  test('opening the viewer on a night that is already decided shows no card', async ({ page }) => {
    await mockFrames(page, undefined, { frames: [row(1, good, null, true), row(2, bad, 'keep', true), row(3, good, 'reject', false)] });
    await openSubframes(page);
    await page.getByRole('button', { name: 'Open frame sub_001.fit' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('group', { name: /frames decided/ })).toHaveCount(0);
  });

  test('the first-run hint names the review keys', async ({ page }) => {
    await mockFrames(page, undefined, twoQueued());
    await openSubframes(page);
    const dialog = await openFirstFrame(page);
    await expect(dialog).toContainText('keep');
    await expect(dialog).toContainText('reject');
    await expect(dialog).toContainText('undo');
  });
});

test.describe('Sub-frames review: delete', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  test('Delete names the count, says it is permanent, and removes the file', async ({ page }) => {
    const deleted: string[] = [];
    await page.route('**/api/library/file?*', r => {
      if (r.request().method() !== 'DELETE') return r.fallback();
      deleted.push(new URL(r.request().url()).searchParams.get('path') ?? '');
      return r.fulfill(json(ok({ deleted: true })));
    });
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('checkbox', { name: 'Select sub_002.fit' }).check();
    await page.getByRole('button', { name: 'Delete…' }).click();

    const dialog = page.getByRole('dialog', { name: 'Delete 1 frame?' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('on disk. It cannot be undone.');
    await expect(dialog.getByRole('button', { name: 'Delete 1 frame' })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Delete 1 frame' }).click();

    await expect.poll(() => deleted).toEqual(['/data/library/M42/2024-03-15/sub_002.fit']);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: '1 frame deleted' })).toBeVisible();
  });

  test('Cancel keeps the files and closes the dialog', async ({ page }) => {
    const deleted: string[] = [];
    await page.route('**/api/library/file?*', r => {
      if (r.request().method() !== 'DELETE') return r.fallback();
      deleted.push('x');
      return r.fulfill(json(ok({ deleted: true })));
    });
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('checkbox', { name: 'Select sub_002.fit' }).check();
    await page.getByRole('button', { name: 'Delete…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect.poll(() => deleted.length).toBe(0);
  });
});

test.describe('Sub-frames review: delete, edge cases', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  test('a linked-folder original needs the tick before it can be deleted', async ({ page }) => {
    const linked = {
      ...row(4, bad, null, false),
      path: '@src/src1/2024-03-15/sub_004.fit',
      name: 'sub_004.fit',
    };
    const deleted: string[] = [];
    await page.route('**/api/library/file?*', r => {
      if (r.request().method() !== 'DELETE') return r.fallback();
      deleted.push(new URL(r.request().url()).toString());
      return r.fulfill(json(ok({ deleted: true })));
    });
    await mockFrames(page, undefined, { frames: [linked], total: 1, measured: 1 });
    await openSubframes(page);
    await page.getByRole('checkbox', { name: 'Select sub_004.fit' }).check();
    await page.getByRole('button', { name: 'Delete…' }).click();

    const dialog = page.getByRole('dialog', { name: 'Delete 1 frame?' });
    const confirm = dialog.getByRole('button', { name: 'Delete 1 frame' });
    await expect(dialog).toContainText('in a linked folder');
    // The required tick must not take the default focus from Cancel: Enter on a delete dialog
    // should never delete.
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('checkbox').check();
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect.poll(() => deleted.length).toBe(1);
    expect(deleted[0]).toContain('deleteLinked=1');
  });

  test('a file that could not be deleted stays selected, and is named', async ({ page }) => {
    const first = row(1, bad, null, false);
    const second = row(2, bad, null, false);
    const deleted: string[] = [];
    await page.route('**/api/library/file?*', r => {
      if (r.request().method() !== 'DELETE') return r.fallback();
      const path = new URL(r.request().url()).searchParams.get('path') ?? '';
      deleted.push(path);
      if (path.endsWith('sub_001.fit')) {
        return r.fulfill(json({ ok: false, error: { code: 'DELETE_FAILED', message: 'Busy' } }, 500));
      }
      return r.fulfill(json(ok({ deleted: true })));
    });
    await mockFrames(page, undefined, { frames: [first, second], total: 2, measured: 2 });
    await openSubframes(page);
    await page.getByRole('button', { name: 'Select' }).click();
    await page.getByRole('menuitem', { name: /^To decide/ }).click();
    await page.getByRole('button', { name: 'Delete…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete 2 frames' }).click();

    await expect.poll(() => deleted.length).toBe(2);
    await expect(page.getByRole('status').filter({ hasText: '1 could not be deleted' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'sub_001.fit' })).toBeVisible();
    // The one that failed is the one still selected, so a retry is one click away.
    await expect(page.getByRole('checkbox', { name: 'Select sub_001.fit' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Select sub_002.fit' })).not.toBeChecked();
  });
});

test.describe('Sub-frames review: a frame that could not be read', () => {
  test('says so on its row, and offers to try again', async ({ page }) => {
    await mockAllRoutes(page);
    // One frame the analyzer could not read: no metrics, no verdict, and a reason.
    const base = makeReport();
    await mockFrames(page, undefined, {
      frames: base.frames.map((f, i) => (i === 1 ? { ...f, metrics: null, verdict: null, kept: false } : f)),
      measured: 2, total: 3, pending: 0,
      failures: { '/data/library/M42/2024-03-15/sub_002.fit': 'not a FITS file' },
    });
    const retries: unknown[] = [];
    await page.route('**/api/library/frame-analysis/retry', async r => {
      retries.push(r.request().postDataJSON());
      await r.fulfill(json(ok({ path: '/data/library/M42/2024-03-15/sub_002.fit', queued: true })));
    });
    await openSubframes(page);
    // A frame with no verdict is not in the queue, so it is looked at under All.
    await page.getByRole('button', { name: /^All\s*3$/ }).click();
    // The row's visible text is the trimmed name, so it is found by its checkbox.
    const failedRow = page.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: 'Select sub_002.fit' }) });
    await expect(failedRow.getByRole('button', { name: 'Try again' })).toBeVisible();
    await failedRow.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => retries).toEqual([{ path: '/data/library/M42/2024-03-15/sub_002.fit' }]);
  });
});

test.describe('Sub-frames review: the batch', () => {
  test('marking a selection is one request, not one per frame', async ({ page }) => {
    await mockAllRoutes(page);
    await mockFrames(page);
    await openSubframes(page);
    const calls: Array<{ method: string; body: unknown }> = [];
    page.on('request', r => {
      if (r.url().includes('/frame-analysis/review')) calls.push({ method: r.method(), body: r.postDataJSON() });
    });
    await page.getByRole('button', { name: /^All\s*3$/ }).click();
    for (const name of ['sub_001.fit', 'sub_002.fit', 'sub_003.fit']) {
      await page.getByRole('checkbox', { name: `Select ${name}` }).check();
    }
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Keep anyway' }).click();
    await expect.poll(() => calls.length).toBe(1);
    expect(calls[0]!.method).toBe('POST');
    expect((calls[0]!.body as { decisions: unknown[] }).decisions).toHaveLength(3);
  });
});

test.describe('Sub-frames review: Export CSV', () => {
  test('downloads the night\'s numbers with an accepted column', async ({ page }) => {
    await mockAllRoutes(page);
    await mockFrames(page);
    await openSubframes(page);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      (async () => {
        await page.getByRole('button', { name: 'More frame actions' }).click();
        await page.getByRole('menuitem', { name: 'Export CSV' }).click();
      })(),
    ]);
    expect(download.suggestedFilename()).toBe('M42_2024-03-15_frames.csv');
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(Buffer.from(c));
    const csv = Buffer.concat(chunks).toString('utf8');
    expect(csv.split('\n')[0]).toBe('file,score,grade,accepted');
    // The rejected frame is graded good but is not accepted: the person's call wins.
    expect(csv).toContain('sub_003.fit,92,good,0');
  });
});

test.describe('Sub-frames review: viewers', () => {
  test('a viewer can read the list and export it, but cannot mark frames', async ({ page }) => {
    await mockAllRoutes(page);
    await mockViewerAuth(page);
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: 'More frame actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Export CSV' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('toolbar', { name: 'Frame actions' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Select' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Review/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Reject \d+ bad/ })).toHaveCount(0);
  });
});

test.describe('Sub-frames review: starting the review', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  test('Review opens the viewer on the first frame that needs a decision', async ({ page }) => {
    await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: 'Review 1 frame' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('sub_002.fit');
  });

  test('Reject bad asks first, rejects every undecided bad frame in one request, and can be undone', async ({ page }) => {
    const { reviews } = await mockFrames(page);
    await openSubframes(page);
    await page.getByRole('button', { name: 'Reject 1 bad frame' }).click();
    // Nothing is sent until the person confirms.
    expect(reviews).toEqual([]);
    await page.getByRole('dialog').getByRole('button', { name: 'Reject 1 bad frame' }).click();
    await expect.poll(() => reviews).toEqual([{ path: '/data/library/M42/2024-03-15/sub_002.fit', keep: false }]);
    const bar = page.getByRole('toolbar', { name: 'Frame actions' });
    await expect(bar).toContainText('1 bad frame rejected');
    await bar.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => reviews.at(-1)).toEqual({ path: '/data/library/M42/2024-03-15/sub_002.fit', keep: null });
    await expect(bar).toContainText('1 frame put back');
  });
});

/** The strip under a long night: as many tiles as fit and no more, whatever the interface size. */
test.describe('Sub-frame viewer thumbnail strip', () => {
  for (const scale of ['1', '1.1', '1.25', '1.5']) {
    test(`never overflows or shows a scroll bar at interface size ${scale}`, async ({ page }) => {
      await mockAllRoutes(page);
      await page.addInitScript(s => localStorage.setItem('nebulis-ui-scale', s), scale);
      const rows = Array.from({ length: 40 }, (_, i) => {
        const n = String(i + 1).padStart(2, '0');
        const f = { ...file(1), name: `sub_0${n}.fit`, path: `/data/library/M42/2024-03-15/sub_0${n}.fit`, timestamp: `2024-03-15T21:${n}:00Z` };
        return { ...row(1, bad, null, false), path: f.path, name: f.name, timestamp: f.timestamp, downloadUrl: f.downloadUrl, file: f };
      });
      await mockFrames(page, undefined, { frames: rows, measured: 40, total: 40 });
      const subs = rows.map(r => r.file);
      await page.route('**/api/library/observations/**', r =>
        r.fulfill(json(ok({ ...MOCK.observationDetail, files: subs, subFiles: subs }))));

      await page.setViewportSize({ width: 1170, height: 1560 });
      await openSubframes(page);
      await page.getByRole('button', { name: 'Review 40 frames' }).click();
      const scroller = page.locator('[data-thumb-scroller]');
      await expect(scroller).toBeVisible();
      await expect(scroller).toHaveCSS('scrollbar-width', 'none');

      // The free width changes with the panel and with the counter beside it, so one size proves little.
      const overflows: string[] = [];
      // Under about 710px at 150% the docked zoom and count leave no room for a tile with both markers.
      for (let width = 1170; width >= 710; width -= 20) {
        await page.setViewportSize({ width, height: 1560 });
        await page.keyboard.press('ArrowRight');
        // Past the panel's 300ms width transition.
        await page.waitForTimeout(450);
        const extra = await scroller.evaluate(el => el.scrollWidth - el.clientWidth);
        if (extra > 0) overflows.push(`${width}px: ${extra}px`);
      }
      expect(overflows).toEqual([]);
    });
  }
});

/** The stretch slider: upright beside the frame where there is room, and it gives the keyboard back. */
test.describe('Sub-frame viewer stretch slider', () => {
  async function openViewer(page: Page, size: { width: number; height: number }) {
    await mockAllRoutes(page);
    // Three undecided frames, so the review queue has somewhere to go.
    await mockFrames(page, undefined, { frames: [1, 2, 3].map(n => row(n, bad, null, false)) });
    await page.setViewportSize(size);
    await openSubframes(page);
    await page.getByRole('button', { name: /^Review \d+ frame/ }).click();
    const slider = page.getByRole('dialog').getByRole('slider', { name: /stretch/i });
    await expect(slider).toBeVisible();
    await page.waitForTimeout(450);
    return slider;
  }

  // A tall window, a short one, and a narrow one where the frame has no margin of its own.
  for (const size of [{ width: 1170, height: 1560 }, { width: 1280, height: 720 }, { width: 700, height: 900 }]) {
    test(`stands clear of the frame and the arrows at ${size.width}x${size.height}`, async ({ page }) => {
      const slider = await openViewer(page, size);
      await expect(slider).toHaveAttribute('aria-orientation', 'vertical');
      const pill = (await page.locator('[data-stretch-control]').boundingBox())!;
      const stage = (await page.locator('[data-fits-stage]').boundingBox())!;
      expect(pill.height).toBeGreaterThan(pill.width * 2);
      expect(pill.x + pill.width).toBeLessThanOrEqual(stage.x);
      const next = (await page.getByRole('button', { name: /next image/i }).boundingBox())!;
      expect(pill.y).toBeGreaterThanOrEqual(next.y + next.height);
    });
  }

  test('up raises the stretch, and a double click puts it back', async ({ page }) => {
    const slider = await openViewer(page, { width: 1170, height: 1560 });
    const box = (await slider.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + 8);
    expect(Number(await slider.inputValue())).toBeGreaterThan(0.8);
    await slider.dblclick({ position: { x: box.width / 2, y: box.height - 8 } });
    await expect(slider).toHaveValue('0.5');
  });

  test('the keyboard works again after a mouse drag', async ({ page }) => {
    const slider = await openViewer(page, { width: 1170, height: 1560 });
    const box = (await slider.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + 20);
    await page.mouse.up();
    await expect(slider).not.toBeFocused();
    const dialog = page.getByRole('dialog');
    const title = await dialog.textContent();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => dialog.textContent()).not.toBe(title);
  });

  test('stays horizontal on a phone, where a downward drag closes the viewer', async ({ page }) => {
    const slider = await openViewer(page, { width: 390, height: 844 });
    await expect(slider).toHaveAttribute('aria-orientation', 'horizontal');
  });
});

/** Stepping through a night must not make the strip grow, shrink or move under the pointer. */
test.describe('Sub-frame viewer thumbnail strip while stepping', () => {
  test('keeps the same slots and width from the first frame to the last, with none left blank', async ({ page }) => {
    await mockAllRoutes(page);
    // 120 frames, so the position goes from one digit to three.
    const rows = Array.from({ length: 120 }, (_, i) => {
      const f = { ...file(1), name: `sub_${i + 1}.fit`, path: `/data/library/M42/2024-03-15/sub_${i + 1}.fit` };
      return { ...row(1, bad, null, false), path: f.path, name: f.name, file: f };
    });
    await mockFrames(page, undefined, { frames: rows, measured: 120, total: 120 });
    const subs = rows.map(r => r.file);
    await page.route('**/api/library/observations/**', r =>
      r.fulfill(json(ok({ ...MOCK.observationDetail, files: subs, subFiles: subs }))));
    await page.setViewportSize({ width: 1170, height: 1560 });
    await openSubframes(page);
    await page.getByRole('button', { name: 'Review 120 frames' }).click();
    const row_ = page.locator('[data-thumb-scroller] > div');
    await expect(row_).toBeVisible();
    await page.waitForTimeout(450);

    const shape = () => row_.evaluate(el =>
      `${el.children.length} slots, ${el.querySelectorAll(':scope > :not(button)').length} blank, ${Math.round(el.getBoundingClientRect().width)}px at ${Math.round(el.getBoundingClientRect().x)}`);
    const seen = new Set<string>();
    // The first frames, the step into two and three digits, and the very end.
    for (const jump of ['Home', 100, 'End'] as const) {
      if (jump === 100) for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');
      if (jump === 'End') for (let i = 0; i < 107; i++) await page.keyboard.press('ArrowRight');
      for (let i = 0; i < (jump === 'Home' ? 12 : 1); i++) {
        await page.waitForTimeout(60);
        seen.add(await shape());
        if (jump === 'Home') await page.keyboard.press('ArrowRight');
      }
    }
    expect([...seen]).toEqual([expect.stringContaining(' 0 blank, ')]);
  });
});

test.describe('Stacked preview (jjmartres/nebulis#105)', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
  });

  const group = (over: Record<string, unknown>) => ({
    group: 'ha|train|cam|1920x1080', filter: 'ha', band: 'Ha', camera: 'ZWO ASI2600MM', panel: null, color: null,
    exposures: ['300.0s'], nights: ['2024-03-15'], frames: 1, capped: 0, rejected: 2,
    state: 'none', progress: null, preview: null, error: null, ...over,
  });
  const preview = (key: string, used: number) => ({ key, frames: used, used, skipped: 0, reference: 'sub_001.fit', width: 4, height: 3, channels: 1, createdAt: '2024-03-16T10:00:00Z' });
  const svg = { status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/>' };

  test("starts a filter's preview, follows it, then shows the picture with what it is", async ({ page }) => {
    await mockFrames(page);
    let started = false;
    const report = (state: 'none' | 'ready') => ({
      available: ['2024-03-15'], nights: ['2024-03-15'], composites: [],
      groups: [group(state === 'ready' ? { state: 'ready', preview: preview('a'.repeat(24), 1) } : {})],
    });
    await page.route('**/api/library/objects/M42/stack-preview**', async r => {
      if (r.request().method() === 'POST') {
        started = true;
        expect(r.request().postDataJSON()).toEqual({ nights: ['2024-03-15'], groups: ['ha|train|cam|1920x1080'] });
        await r.fulfill(json(ok({ ...report('none'), groups: [group({ state: 'running', progress: { phase: 'align', done: 0, total: 1 } })] })));
        return;
      }
      await r.fulfill(json(ok(report(started ? 'ready' : 'none'))));
    });
    await page.route('**/api/library/stack-preview/*.jpg', r => r.fulfill(svg));
    await openSubframes(page);

    const card = page.getByRole('region', { name: 'Stacked preview' });
    await expect(card.getByText('Ha · 1 kept frame · 300.0s · 2 rejected left out')).toBeVisible();
    await card.getByRole('button', { name: 'Make the preview' }).click();
    await expect(card.getByRole('status')).toContainText('Aligning: 0 of 1 frames');
    await expect(card.getByText('1 frame aligned on sub_001.fit and averaged, rejected frames left out. A preview: no calibration, no drizzle.')).toBeVisible();
    await expect(card.getByRole('img', { name: 'Stacked preview of 1 frame' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Make the preview' })).toHaveCount(0);
  });

  test("a mono camera's filters each get a tab, then compose in color", async ({ page }) => {
    await mockFrames(page);
    const bands = ['R', 'G', 'B'] as const;
    const groups = bands.map((b, i) => group({ group: `${b}|cam`, filter: b.toLowerCase(), band: b, color: false, state: 'ready', preview: preview(String(i).repeat(24), 10) }));
    await page.route(u => /\/api\/library\/objects\/M42\/stack-preview(\?|$)/.test(u.pathname + u.search), r => r.fulfill(json(ok({
      available: ['2024-03-15'], nights: ['2024-03-15'], groups,
      composites: [{ family: 'cam', preset: 'rgb', groups: { R: 'R|cam', G: 'G|cam', B: 'B|cam' }, ready: true }],
    }))));
    let asked: unknown = null;
    await page.route('**/api/library/objects/M42/stack-preview/composite', async r => {
      asked = r.request().postDataJSON();
      await r.fulfill(json(ok({ key: 'c'.repeat(24), width: 4, height: 3 })));
    });
    await page.route('**/api/library/stack-preview/*.jpg', r => r.fulfill(svg));
    await openSubframes(page);

    const card = page.getByRole('region', { name: 'Stacked preview' });
    await expect(card.getByRole('tab')).toHaveCount(3);
    await card.getByRole('tab', { name: /^G/ }).click();
    await expect(card.getByRole('tab', { name: /^G/ })).toHaveAttribute('aria-selected', 'true');
    await card.getByRole('button', { name: 'RGB' }).click();
    await expect(card.getByRole('img', { name: 'RGB color preview' })).toBeVisible();
    expect(asked).toEqual({ nights: ['2024-03-15'], family: 'cam', preset: 'rgb' });
    await expect(card.getByText('RGB from the stacked previews through R, G, B, laid on each other by their stars. Each color is stretched on its own.')).toBeVisible();
  });

  test('is not there when the night keeps nothing to stack', async ({ page }) => {
    await mockFrames(page);
    await page.route('**/api/library/objects/M42/stack-preview**', r =>
      r.fulfill(json(ok({ available: ['2024-03-15'], nights: ['2024-03-15'], groups: [], composites: [] }))));
    await openSubframes(page);
    await expect(page.getByRole('region', { name: 'Stacked preview' })).toHaveCount(0);
  });
});
