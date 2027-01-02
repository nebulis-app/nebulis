import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import { mockAllRoutes, mockAdminAuth, MOCK } from './fixtures/mocks';

test.describe('Observations Calendar', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/observations');
  });

  test('shows page heading', async ({ page }) => {
    // Exact: the page also carries a "Recent Observations" section heading, so
    // a loose /observation/i match is a strict-mode violation the moment that
    // section has data to render.
    await expect(page.getByRole('heading', { name: 'Observations', exact: true })).toBeVisible();
  });

  // The calendar view is scoped to one month, and it opens on the month of the
  // most recent night (March 2024 in the fixture) rather than on today. So the
  // grid shows M42 and not M31, which is a month earlier. The whole record is
  // the List view's job, asserted below.
  test('renders the landing month from the API', async ({ page }) => {
    await expect(page.getByRole('link', { name: /Orion Nebula/ })).toBeVisible();
  });

  test('list view renders every observation from the API', async ({ page }) => {
    await page.getByRole('button', { name: 'List' }).click();
    await expect(page.getByText('Orion Nebula').first()).toBeVisible();
    await expect(page.getByText('Andromeda Galaxy').first()).toBeVisible();
  });

  test('shows the month it is displaying', async ({ page }) => {
    // The month label is now the MonthYearMenu trigger (a button that opens the
    // month/year picker), not a heading.
    await expect(page.getByRole('button', { name: 'March 2024', exact: true })).toBeVisible();
  });

  test('shows constellation labels', async ({ page }) => {
    await expect(page.getByText('Orion').first()).toBeVisible();
  });

  test('clicking an observation navigates to detail', async ({ page }) => {
    await page.getByText('Orion Nebula').first().click();
    await expect(page).toHaveURL(/\/observations\/M42\/2024-03-15/);
  });

  test('new observation button navigates to creation form', async ({ page }) => {
    // The calendar no longer links to /observations/new. Creating an observation
    // now opens the Log Observation modal from the Library (the standalone
    // /observations/new page still exists for deep links).
    await page.goto('/library');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('menuitem', { name: /new observation/i }).click();

    const dialog = page.getByRole('dialog', { name: 'Log Observation' });
    await expect(dialog).toBeVisible();
    // Scoped to the dialog: the Library behind it has its own search box.
    await expect(dialog.getByPlaceholder(/search/i)).toBeVisible();
  });

  test('calendar navigation buttons are present', async ({ page }) => {
    await expect(page.getByRole('button', { name: /previous|chevron-left|←|prev/i })
      .or(page.locator('[aria-label*="prev"]'))
      .or(page.locator('button').filter({ has: page.locator('svg') }).first())
    ).toBeVisible();
  });

  test('notes indicator shown for observations with notes', async ({ page }) => {
    // M42 hasNotes: true — some notes icon/badge should appear. Previously
    // wrapped in `.catch(() => {})` which swallowed any failure; the empty
    // catch made the test pass even when the indicator never rendered.
    await expect(
      page.locator('[title*="note"], [aria-label*="note"], [data-testid*="note"]')
        .or(page.getByText(/note/i)),
    ).toBeVisible({ timeout: 3000 });
    await expect(page.getByText('Orion Nebula')).toBeVisible();
  });
});

test.describe('New Observation Form', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/observations/new');
  });

  test('shows object name input', async ({ page }) => {
    await expect(page.getByLabel(/object name/i)
      .or(page.getByPlaceholder(/object name/i))
      .or(page.getByRole('textbox').first())
    ).toBeVisible();
  });

  test('shows date input', async ({ page }) => {
    await expect(page.locator('input[type="date"]')
      .or(page.getByLabel(/date/i))
    ).toBeVisible();
  });

  test('submit creates observation and redirects', async ({ page }) => {
    let postBody = '';
    await page.route('**/api/library/manual-observations', r => {
      postBody = r.request().postData() ?? '';
      return r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: { objectId: 'M101', date: '2024-03-20' } }),
      });
    });

    const nameInput = page.getByLabel(/object name/i)
      .or(page.getByPlaceholder(/object name/i))
      .or(page.getByRole('textbox').first());
    await nameInput.fill('M101');

    const dateInput = page.locator('input[type="date"]');
    await expect(dateInput).toBeVisible();
    await dateInput.fill('2024-03-20');

    await page.getByRole('button', { name: /create|save|submit/i }).click();
    await expect(page).toHaveURL(/\/observations\/M101\/2024-03-20/);
    // The redirect target comes from the mocked response, so also prove the
    // form actually sent what was typed.
    expect(postBody).toContain('M101');
    expect(postBody).toContain('2024-03-20');
  });
});

test.describe('Observation Detail', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    // Provide files in the observation detail
    await page.route('**/api/library/observations/M42/2024-03-15', r =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          data: {
            ...MOCK.observationDetail,
            files: MOCK.sessionFiles,
            stackedFiles: [MOCK.sessionFiles[0]],
            imageFiles: [MOCK.sessionFiles[1]],
            subFiles: [MOCK.sessionFiles[2]],
          },
        }),
      }));
    await page.goto('/observations/M42/2024-03-15');
  });

  test('shows object name in heading', async ({ page }) => {
    // The hero h1 prints the common name, as the object page does, and the same text
    // also appears in the breadcrumb, the About heading and its body copy.
    await expect(page.getByRole('heading', { name: 'Orion Nebula', exact: true })).toBeVisible();
  });

  test('shows observation date', async ({ page }) => {
    // Match the formatted hero date rather than the ISO fragment, which is also
    // part of every filename in the file grid ("..._2024-03-15.fit").
    await expect(page.getByText(/March 15, 2024/i)).toBeVisible();
  });

  test('shows the pictures, with the FITS files folded under them', async ({ page }) => {
    await expect(page.getByText('M42_2024-03-15.jpg')).toBeVisible();
    await expect(page.getByTitle('Stacked_M42_2024-03-15.fit', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: /FITS file/ }).click();
    await expect(page.getByTitle('Stacked_M42_2024-03-15.fit', { exact: true })).toBeVisible();
  });

  test('steps to the night before, which opens on its own page', async ({ page }) => {
    await expect(page.getByText('Night 2 of 2')).toBeVisible();
    // There is no later night, so the step says so and goes nowhere.
    await expect(page.getByRole('link', { name: 'Next night' })).toHaveAttribute('aria-disabled', 'true');
    await page.getByRole('link', { name: /^Previous night, Feb 10/ }).click();
    await expect(page).toHaveURL(/\/observations\/M42\/2024-02-10$/);
    await expect(page.getByText('Night 1 of 2')).toBeVisible();
  });

  test('all the conditions and the map open from the page', async ({ page }) => {
    await page.getByRole('button', { name: 'All conditions' }).click();
    await expect(page.getByRole('dialog', { name: 'Conditions' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('region', { name: 'Place and setup' }).getByRole('button', { name: 'Change' }).click();
    await expect(page.getByRole('dialog', { name: 'Place and setup' })).toBeVisible();
  });

  test('notes panel is visible', async ({ page }) => {
    // The note itself shows under the title, beside the action that edits it.
    await expect(page.getByRole('button', { name: 'Session notes', exact: true })).toBeVisible();
    await expect(page.getByText(/Good session/)).toBeVisible();
  });

  test('notes form fields are present', async ({ page }) => {
    // Notes are edited in a modal opened from the hero's "Session notes" action,
    // not inline on the page.
    await page.getByRole('button', { name: 'Session notes', exact: true }).click();

    const dialog = page.getByRole('dialog', { name: 'Session Notes' });
    await expect(dialog).toBeVisible();
    // The seeing rating row and the free-text notes area are the form fields.
    await expect(dialog.getByText('Seeing', { exact: true })).toBeVisible();
    await expect(dialog.getByPlaceholder(/observing conditions/i)).toBeVisible();
  });

  test('back navigation link is present', async ({ page }) => {
    await expect(page.getByRole('link', { name: /back|observations/i })
      .or(page.locator('a[href="/observations"]'))
    ).toBeVisible();
  });

  test('the file-location button shows the session folder on disk', async ({ page }) => {
    await page.route('**/api/library/objects/*/location*', r =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: {
          storage: 'local',
          libraryRoot: '/srv/nebulis/library',
          object: { relPath: 'M42', path: '/srv/nebulis/library/M42', exists: true },
          session: { relPath: 'M42/2024-03-15', path: '/srv/nebulis/library/M42/2024-03-15', exists: true },
          variants: [],
        } }),
      }));
    await page.getByRole('button', { name: /more actions/i }).click();
    await page.getByRole('menuitem', { name: /show file location/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('/srv/nebulis/library/M42/2024-03-15')).toBeVisible();
  });

});

// Regression test for the hero-image layout-shift fix: it previously had no
// reserved space before it loaded (no width/height/aspect-ratio available
// ahead of time), so the hero — and everything below it: tabs, file grid —
// jumped from ~0 height to full height the instant the image finished
// loading. That jump landing while someone was mid-scroll read as the page
// jittering. Fixed by a fixed-size loading placeholder that the real image
// replaces once it fires `onLoad`, mirroring the pattern FitsPreview already
// used for FITS heroes. The swap is now a hidden/flex toggle on the image's
// own wrapper (not an opacity fade on the `<img>` itself): the wrapper has to
// be absent from layout while loading so the column can shrink-wrap to the
// picture's real aspect ratio once it's known, which an opacity-0-but-still-
// laid-out image would have defeated.
//
// Separate describe block (own beforeEach, no shared `Observation Detail`
// setup) so the hero's image route can be mocked before the page's single
// navigation — reusing that block's shared `goto` and reloading afterward
// to swap the mock hits an unrelated, pre-existing bug where a hard reload
// mis-resolves the processed-images route to the wrong mock handler and
// crashes the page (`processedImages.find is not a function`, reproduces
// even without touching the hero image route at all). Worth a look
// separately; out of scope here.
test.describe('Observation Detail hero image', () => {
  test('reaches full opacity after loading, with no stuck loading placeholder', async ({ page }) => {
    await mockAllRoutes(page);
    await page.route('**/api/library/observations/M42/2024-03-15', r =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          data: {
            ...MOCK.observationDetail,
            files: MOCK.sessionFiles,
            stackedFiles: [MOCK.sessionFiles[0]],
            imageFiles: [MOCK.sessionFiles[1]],
            subFiles: [MOCK.sessionFiles[2]],
          },
        }),
      }));
    // The trailing `**` (not `*`) matters: the query string
    // (`?path=/data/library/...`) contains slashes, which a single `*` won't
    // span, so the route silently never matches and the request falls
    // through unmocked.
    await page.route('**/api/library/file**', r =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: fs.readFileSync('tests/e2e/fixtures/tiny.jpg') }));
    // Without this, mockAllRoutes' `objects/**` catch-all (registered for
    // e.g. `/library/objects/M42`) also matches this session's
    // processed-images request and returns a single object instead of an
    // array, crashing the page on `processedImages.find`. Pre-existing gap
    // in the shared fixture, unrelated to the hero image; out of scope here.
    await page.route('**/api/library/objects/M42/sessions/2024-03-15/processed-images', r =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [] }) }));

    await page.goto('/observations/M42/2024-03-15');

    const hero = page.getByAltText(/Orion Nebula/);
    await expect(hero).toBeVisible();
    // The wrapper that was hidden while loading must have swapped to shown:
    // a stuck loading placeholder would leave the spinner on screen forever
    // instead of ever revealing the image.
    await expect(page.locator('.animate-spin')).toHaveCount(0);
  });
});

test.describe('Observation Detail: the banner picture and the next step', () => {
  const sub = MOCK.sessionFiles[2];
  const finished = {
    id: 'p1', objectId: 'M42', date: '2024-03-15', filename: 'edit.jpg', originalName: 'edit.jpg', title: 'My edit', notes: '', size: 10,
    mimeType: 'image/jpeg', uploadedAt: '2024-03-20T10:00:00Z', url: '/api/library/file?path=edit.jpg', path: 'M42/processed/edit.jpg',
    thumbUrl: null, previewUrl: null, runId: null, runDates: ['2024-02-10', '2024-03-15'], source: 'user',
  };
  async function openNight(page: Page, { online, stacked }: { online: boolean; stacked: number }) {
    await mockAllRoutes(page);
    await mockAdminAuth(page);
    const answer = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data }) });
    await page.route('**/api/telescopes/status', r => r.fulfill(answer({ online })));
    await page.route('**/api/library/file**', r => r.fulfill({ status: 200, contentType: 'image/jpeg', body: fs.readFileSync('tests/e2e/fixtures/tiny.jpg') }));
    await page.route('**/api/library/objects/M42/sessions/2024-03-15/processed-images', r => r.fulfill(answer([finished])));
    await page.route('**/api/library/objects/M42/frame-analysis/nights**', r => r.fulfill(answer({
      objectId: 'M42',
      nights: [{ date: '2024-03-15', total: 1, measured: 1, pending: 0, failures: {}, frames: [{ path: sub.path, review: 'keep', verdict: { grade: 'good', flags: [] } }] }],
    })));
    await page.route('**/api/library/observations/M42/2024-03-15', r => r.fulfill(answer({
      ...MOCK.observationDetail, files: MOCK.sessionFiles, night: { integrationSec: 5090, framesStacked: stacked },
    })));
    await page.goto('/observations/M42/2024-03-15');
  }

  test('a finished picture in the banner carries the crown, not the telescope stack', async ({ page }) => {
    await openNight(page, { online: false, stacked: 1 });
    await expect(page.getByText(/^Processed · 2 nights/)).toBeVisible();
    const mine = page.getByRole('region', { name: 'Your processed images' });
    await expect(mine.locator('.lucide-crown')).toHaveCount(1);
    await expect(mine.getByRole('button', { name: 'Set as session image' })).toHaveCount(0);
    // The telescope's picture offers the crown instead of showing it.
    await expect(page.getByRole('region', { name: 'From this night' }).getByRole('button', { name: 'Set as session image' })).toHaveCount(1);
  });

  test('a partly synced night asks for the rest of its frames', async ({ page }) => {
    await openNight(page, { online: true, stacked: 509 });
    await expect(page.getByRole('button', { name: 'Get the other frames' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stack', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Frames', exact: true })).toContainText('1 of 509 in your library');
  });

  test('with the telescope off, stacking what is here is the next step', async ({ page }) => {
    await openNight(page, { online: false, stacked: 509 });
    await expect(page.getByRole('button', { name: 'Stack 1 frame' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Get the other frames' })).toHaveCount(0);
    await expect(page.getByText('Turn on the telescope to get the rest.')).toBeVisible();
  });
});
