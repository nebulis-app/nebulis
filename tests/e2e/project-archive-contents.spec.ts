import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, ok, json } from './fixtures/mocks';

/**
 * A processing archive opened on the object page: finals, report, log and
 * file list, all from GET /project-archives/:id/contents. The report and log
 * are written by an outside tool, so the HTML planted in them below must show
 * up as text and never become markup.
 */

const ARCHIVE = {
  id: 'proj_1',
  objectId: 'M42',
  filename: 'M42_run.zip',
  originalName: 'M42_run.zip',
  title: 'HaRGB run',
  notes: '',
  software: 'astroagent',
  size: 3_500_000_000,
  mimeType: 'application/zip',
  uploadedAt: '2026-11-20T21:14:03Z',
  url: '/api/library/project-archives/proj_1',
  path: 'M42/project-archives/M42_run.zip',
};

const CONTENTS = {
  archiveId: 'proj_1',
  entries: [
    { path: 'run/report.json', size: 900, kind: 'report', readable: true, previewable: false },
    { path: 'run/finals/M42_final.png', size: 1200, kind: 'image', readable: true, previewable: true },
    { path: 'run/previews/01.jpg', size: 800, kind: 'image', readable: true, previewable: true },
    { path: 'run/processing.log', size: 40, kind: 'log', readable: true, previewable: false },
    { path: 'run/doc/index.html', size: 300, kind: 'document', readable: true, previewable: false },
  ],
  skipped: 1,
  truncated: false,
  reportPath: 'run/report.json',
  report: {
    format: 'nebulis-processing-report',
    version: 1,
    tool: { name: 'astroagent', version: '0.9.0' },
    target: { name: 'M42' },
    summary: 'Three nights <img src=x onerror="window.__pwned=1">',
    stages: [
      {
        name: 'Background extraction',
        measurements: [{ label: 'Gradient', value: 4.1, unit: '%' }],
        proposal: '<b>Apply DBE</b> with 24 samples',
        decision: 'accepted',
        preview: 'run/previews/01.jpg',
      },
      {
        name: 'Noise reduction',
        measurements: [],
        decision: 'adjusted',
        decisionNote: 'Lowered to 0.7',
        preview: null,
      },
    ],
  },
  reportError: null,
  finals: [
    {
      path: 'run/finals/M42_final.png',
      title: 'M42 HaRGB',
      size: 1200,
      previewable: true,
      processedImage: { id: 'proc_1', title: 'Orion final', thumbUrl: null },
    },
  ],
  finalsSource: 'report',
  log: { path: 'run/processing.log', text: 'stage 1 ok\n<script>window.__pwned=2</script>\n', size: 40, truncated: false },
  documents: ['run/doc/index.html'],
};

// A one-pixel PNG for every preview the panel asks for.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function mockArchive(page: Page, contents: unknown) {
  await page.route('**/api/library/objects/M42/project-archives', r => r.fulfill(json(ok([ARCHIVE]))));
  await page.route('**/api/library/project-archives/proj_1/contents', r => r.fulfill(json(ok(contents))));
  await page.route('**/api/library/project-archives/proj_1/entry**', r =>
    r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
}

async function openContents(page: Page) {
  await page.goto('/object/M42');
  await page.getByRole('button', { name: 'Show what is inside' }).click();
  await expect(page.getByTestId('archive-contents')).toBeVisible();
}

test.describe('Processing archive contents', () => {
  test.beforeEach(async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
  });

  test('shows the finals, the report, the log and the files', async ({ page }) => {
    await mockArchive(page, CONTENTS);
    await openContents(page);
    const panel = page.getByTestId('archive-contents');

    const final = panel.getByTestId('archive-final');
    await expect(final).toContainText('M42 HaRGB');
    await expect(final).toContainText('Processed image: Orion final');
    await expect(final.locator('img')).toHaveAttribute('src', /entry\?path=run%2Ffinals%2FM42_final\.png$/);

    const stages = panel.getByTestId('archive-stage');
    await expect(stages).toHaveCount(2);
    await expect(stages.first()).toContainText('Background extraction');
    await expect(stages.first()).toContainText('Accepted');
    await expect(stages.first()).toContainText('4.1 %');
    await expect(stages.first().locator('img')).toHaveAttribute('src', /path=run%2Fpreviews%2F01\.jpg/);
    await expect(stages.nth(1)).toContainText('Adjusted');
    await expect(stages.nth(1)).toContainText('Lowered to 0.7');

    await expect(panel.getByTestId('archive-log')).toContainText('stage 1 ok');
    await expect(panel.getByText("The archive's documentation is in the file list, to download.")).toBeVisible();
    await expect(panel.getByText('1 file with an unsafe name was left out.')).toBeVisible();

    await panel.getByRole('button', { name: /5 files/ }).click();
    const files = panel.getByTestId('archive-files');
    await expect(files.locator('li')).toHaveCount(5);
    await expect(files.getByRole('link', { name: 'Download run/doc/index.html' }))
      .toHaveAttribute('href', /entry\?path=run%2Fdoc%2Findex\.html&download=1$/);
    await expect(panel.getByRole('link', { name: 'Download archive' })).toHaveAttribute('href', ARCHIVE.url);
  });

  test('shows HTML from the report and log as text', async ({ page }) => {
    await mockArchive(page, CONTENTS);
    await openContents(page);
    const panel = page.getByTestId('archive-contents');

    await expect(panel.getByText('<b>Apply DBE</b> with 24 samples')).toBeVisible();
    await expect(panel.getByText('Three nights <img src=x onerror="window.__pwned=1">')).toBeVisible();
    await expect(panel.getByTestId('archive-log')).toContainText('<script>window.__pwned=2</script>');
    // None of it became an element.
    await expect(panel.locator('b')).toHaveCount(0);
    await expect(panel.locator('script')).toHaveCount(0);
    await expect(panel.locator('img[src="x"]')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  });

  test('says why a report was refused and still shows the finals and log', async ({ page }) => {
    await mockArchive(page, {
      ...CONTENTS,
      report: null,
      reportError: 'report.json is format version 2; this Nebulis reads version 1',
      finalsSource: 'convention',
    });
    await openContents(page);
    const panel = page.getByTestId('archive-contents');
    await expect(panel.getByTestId('archive-report-error')).toContainText('format version 2');
    await expect(panel.getByTestId('archive-stage')).toHaveCount(0);
    await expect(panel.getByTestId('archive-final')).toHaveCount(1);
    await expect(panel.getByTestId('archive-log')).toContainText('stage 1 ok');
  });
});
