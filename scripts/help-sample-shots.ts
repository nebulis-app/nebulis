/**
 * Help pictures of screens the library behind the capture has nothing for: an archive disk, an ASIAIR's night, a DWARF's plan,
 * a rig's trends. Every number, name and address here is made up and lives only in the browser tab.
 * Used by capture-help-screenshots.ts, which gives each shot a page whose other answers are already cleaned.
 */
import type { Locator, Page } from '@playwright/test';
import sharp from 'sharp';
import { newDesign } from '../src/lib/bookDesign';

export interface Tools {
  shot: (name: string, run: (page: Page) => Promise<void>, scale?: number) => void;
  go: (page: Page, url: string) => Promise<void>;
  save: (dest: string, shot: Buffer) => Promise<void>;
  view: (page: Page) => Promise<Buffer>;
  box: (l: Locator) => Promise<Buffer>;
  redact: (page: Page) => Promise<void>;
  mockFrames: (page: Page, objectId: string, date: string) => Promise<void>;
  mockStackingExport: (page: Page, objectId: string, date: string) => Promise<void>;
  latestNight: (page: Page, object?: string) => Promise<string>;
  /** The real, cleaned answer of a call, changed before the page sees it. */
  patch: (page: Page, pattern: RegExp, change: (data: unknown) => unknown) => Promise<void>;
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const GB = 1024 ** 3;
const MIN = 60_000;
const answer = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data }) });
const mock = (page: Page, pattern: string | RegExp, data: unknown) => page.route(pattern, r => r.fulfill(answer(data)));
/** A repeatable stand-in for chance, so a second run draws the same charts. */
const wobble = (i: number) => { const x = Math.sin(i * 12.9898) * 43758.5453; return x - Math.floor(x) - 0.5; };

const RIG = {
  id: 'rig-1', name: 'Refractor', model: 'ASIAIR', hostname: '192.168.1.40', shareName: 'ASIAIR', username: 'guest', password: '', createdAt: '2026-01-10T12:00:00Z',
  kind: 'asiair', color: '#8b5cf6', autoImportEnabled: true, autoImportInterval: 60, archivedAt: null, connectionType: 'smb', localPath: '', deviceId: null,
  transports: [], activeTransportId: null, importJpg: true, importFits: true, importThumbnails: true, importSubFrames: true, importVideos: false,
  archiveAllFiles: false, syncCalibrationFrames: true, trackDeviceIdentity: true, pinnedTransportId: null, activeOpticalConfigId: 'cfg-2',
  opticalConfigs: [
    { id: 'cfg-1', profileId: 'rig-1', name: 'Native', focalLengthMm: 600, sensorWidthMm: 23.5, sensorHeightMm: 15.7, pixelSizeUm: 3.76, createdAt: '2026-01-10T12:00:00Z', reducerGearId: null },
    { id: 'cfg-2', profileId: 'rig-1', name: '0.8x reducer', focalLengthMm: 480, sensorWidthMm: 23.5, sensorHeightMm: 15.7, pixelSizeUm: 3.76, createdAt: '2026-01-11T12:00:00Z', reducerGearId: 'g-red' },
  ],
  rig: { sensorType: 'mono', filters: ['H', 'SII'], mount: 'equatorial', flipPauseMinutes: 10 }, usedFilters: ['H', 'SII'],
};
const SEESTAR = { ...RIG, id: 'seestar-1', name: 'Seestar', model: 'Seestar S50', kind: 'seestar-s50', hostname: 'seestar.local', shareName: 'EMMC Images', color: '#14b8a6', opticalConfigs: [], activeOpticalConfigId: null, rig: undefined, usedFilters: [] };
const DWARF = { ...SEESTAR, id: 'dwarf-1', name: 'DWARF 3', model: 'DWARF 3', kind: 'dwarf-3', hostname: '192.168.1.50', color: '#f59e0b', connectionType: 'ftp' };
const gear = (id: string, kind: string, brand: string, name: string, specs = {}) => ({
  id, kind, name, brand, model: '', specs, telescopeId: 'rig-1', notes: '', archivedAt: null, createdAt: '2026-01-10T12:00:00Z', updatedAt: '2026-01-10T12:00:00Z',
});
const GEAR = [
  gear('g-ota', 'ota', 'Sky-Watcher', 'Esprit 100ED'), gear('g-cam', 'camera', 'ZWO', 'ASI2600MM Pro', { frameName: 'ZWO ASI2600MM Pro' }), gear('g-efw', 'filterWheel', 'ZWO', 'EFW'),
  gear('g-eaf', 'focuser', 'ZWO', 'EAF'), gear('g-caa', 'rotator', 'ZWO', 'CAA'), gear('g-mount', 'mount', 'ZWO', 'AM5'), gear('g-red', 'reducer', 'Sky-Watcher', '0.8x reducer'),
  gear('g-ha', 'filter', 'Antlia', '3nm Ha', { frameName: 'H' }), gear('g-s2', 'filter', 'Antlia', '3nm SII', { frameName: 'SII' }),
];

async function mockScopes(page: Page, scopes: { id: string; name: string; color: string; kind: string; hostname: string; connectionType: string }[]) {
  await mock(page, '**/api/telescopes', scopes);
  await mock(page, '**/api/telescopes/status/all', scopes.map(s => ({
    id: s.id, name: s.name, color: s.color, kind: s.kind, hostname: s.hostname, configured: true, online: true, latencyMs: 12, checkedAt: new Date().toISOString(), transportKind: s.connectionType,
  })));
  await mock(page, '**/api/gear', GEAR);
  await mock(page, '**/api/telescopes/*/seen-gear', { cameras: [{ name: 'ZWO ASI2600MM Pro', focalMm: 480, nights: 22 }], filters: [{ name: 'H', frames: 1240 }, { name: 'SII', frames: 610 }] });
}

const VOLUMES = [
  { path: '/Volumes/Astro', label: 'Astro', totalBytes: 2000 * GB, freeBytes: 1100 * GB, writable: true, external: true },
  { path: '/Volumes/Archive', label: 'Archive', totalBytes: 4000 * GB, freeBytes: 3100 * GB, writable: true, external: true },
  { path: '/', label: 'Macintosh HD', totalBytes: 1000 * GB, freeBytes: 200 * GB, writable: true, external: false },
];
async function mockDisks(page: Page, volumes: unknown[], folders: Record<string, string[]>, sep = '/') {
  await mock(page, '**/api/storage/volumes', { volumes });
  await mock(page, '**/api/storage/client-locality', { sameMachine: false, serverName: 'astro-server' });
  await page.route('**/api/storage/browse**', r => {
    const at = new URL(r.request().url()).searchParams.get('path') ?? '/';
    return r.fulfill(answer({ path: at, directories: (folders[at] ?? []).map(name => ({ name, path: `${at}${sep}${name}` })) }));
  });
}

/** A made-up book. */
export const SAMPLE_BOOK = {
  id: 'b1', title: 'Two years under the stars', subtitle: 'Backyard nights', introduction: null, coverObjectId: 'M42', coverImageId: null, objectIds: ['M42', 'M16', 'M31', 'M27', 'M51', 'M8', 'M13', 'M33', 'M45', 'M57', 'M81', 'M101', 'NGC2281', 'NGC7635'], order: 'manual', index: 'constellation',
  paper: 'a4', tone: 'light', parts: ['picture', 'about'], albumId: null, objectImageIds: {}, picturesPerObject: 1, pictureLayout: 'stacked', chapterLayout: 'picture', objectPictureIds: {}, createdAt: '2026-12-01T12:00:00Z', updatedAt: '2026-12-01T12:00:00Z',
};

export function addSampleShots({ shot, go, save, view, box, redact, mockFrames, mockStackingExport, latestNight, patch }: Tools) {
  /** The part of the page the given elements cover, with a margin. The window grows first so that nothing is cut off. */
  async function area(page: Page, parts: Locator[], pad = 12): Promise<Buffer> {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height: 2600 });
    await wait(500);
    await redact(page);
    const boxes = await Promise.all(parts.map(async l => { const b = await l.boundingBox(); if (!b) throw new Error('part of the picture is not on the page'); return b; }));
    const x = Math.max(0, Math.min(...boxes.map(b => b.x)) - pad);
    const y = Math.max(0, Math.min(...boxes.map(b => b.y)) - pad);
    const right = Math.min(size.width, Math.max(...boxes.map(b => b.x + b.width)) + pad);
    const bottom = Math.max(...boxes.map(b => b.y + b.height)) + pad;
    return page.screenshot({ type: 'png', clip: { x, y, width: right - x, height: bottom - y } });
  }
  /** The page at the given window height. */
  async function tall(page: Page, height: number): Promise<Buffer> {
    await page.setViewportSize({ width: 1400, height });
    await wait(700);
    return view(page);
  }
  const dialog = (page: Page) => page.getByRole('dialog').last();

  /* ── Archive ──────────────────────────────────────────────────────────── */
  async function openArchive(page: Page, enabled: boolean, path = '/Volumes/Archive') {
    const config = {
      enabled, path, locationType: 'local', network: { host: '', share: '', domain: '', username: '', hasPassword: false, subpath: '' }, archiveId: 'archive-1',
      scope: 'all', selectedObjects: [], includeSubframes: true, copyMinAgeDays: enabled ? 3 : 0, copyMinAgeEnabled: enabled, scheduleEnabled: true, scheduleMode: 'daily',
      scheduleHour: 2, scheduleMinute: 0, scheduleIntervalHours: 24, scheduleCron: '', retentionDays: 0, retentionEnabled: false, retentionSubframesOnly: false,
      removeLocalAfter: false, lastRunAt: enabled ? '2026-12-22T02:00:00Z' : '', lastResult: enabled ? 'Archived 212 files, 0 already there' : '',
    };
    await mock(page, '**/api/storage/archive', { config, destination: { state: path ? 'match' : 'unconfigured', path, foundArchiveId: null, locationType: 'local', network: config.network, networkSupported: true, sameDiskAsLibrary: false } });
    await mock(page, '**/api/storage/archive/run/status', { progress: { running: false, phase: 'idle', filesTotal: 0, filesDone: 0, bytesTotal: 0, bytesDone: 0, copied: 0, skipped: 0, warnings: [] }, running: false, lastRun: null });
    const object = (folderName: string, objectId: string, filesTotal: number, subframes: number, gb: number, missingLocally: number) =>
      ({ folderName, objectId, willCreate: false, firstArchivedAt: '2026-08-23T02:00:00Z', lastArchivedAt: '2026-12-22T02:00:00Z', filesTotal, subframes, bytes: gb * GB, missingLocally });
    const night = '2026-10-22_21-40-12';
    const file = (name: string, isSubframe: boolean, mb: number, presentLocally: boolean) => ({ relPath: `${night}/${name}`, isSubframe, bytes: mb * 1024 ** 2, presentLocally });
    await page.route('**/api/storage/archive/contents**', r => r.fulfill(answer(r.request().url().includes('folder=')
      ? { files: [file('Stacked_148_M42.jpg', false, 2.4, true), file('Stacked_148_M42.fit', false, 48, true), file('M42_sub/Light_M42_0001.fit', true, 23, false), file('M42_sub/Light_M42_0002.fit', true, 23, false), file('M42_sub/Light_M42_0003.fit', true, 23, false)] }
      : { objects: [object('M 31', 'M31', 212, 200, 6.4, 0), object('M 42', 'M42', 148, 140, 4.1, 140), object('NGC 7000', 'NGC7000', 96, 90, 2.9, 0)] })));
    await mockDisks(page, VOLUMES, { '/Volumes/Archive': [] });
    await go(page, '/settings?tab=storage&section=archive');
  }
  const archiveCard = (page: Page) => page.getByRole('heading', { name: /external archive/i }).locator('xpath=ancestor::*[self::section or contains(@class,"rounded-2xl")][1]');
  shot('archive/overview', async p => { await openArchive(p, true); await save('archive/overview.webp', await area(p, [archiveCard(p)])); });
  shot('archive/browse', async p => {
    await openArchive(p, true);
    await p.getByRole('button', { name: 'Browse archive' }).click();
    await dialog(p).getByText('NGC 7000').waitFor();
    await save('archive/browse.webp', await box(dialog(p)));
  }, 2);
  shot('archive/restore', async p => {
    await openArchive(p, true);
    await p.getByRole('button', { name: 'Browse archive' }).click();
    await dialog(p).getByRole('button', { name: /M 42/ }).click();
    await dialog(p).getByRole('checkbox', { name: /0001/ }).check();
    await dialog(p).getByRole('checkbox', { name: /0002/ }).check();
    await save('archive/restore.webp', await box(dialog(p)));
  }, 2);
  shot('archive/choose-disk', async p => {
    await openArchive(p, false, '');
    await p.getByRole('button', { name: 'Set up archive', exact: true }).click();
    await p.getByRole('button', { name: 'Choose folder', exact: true }).click();
    await dialog(p).getByRole('button', { name: /\/Volumes\/Archive/ }).first().click();
    await wait(600);
    await save('archive/choose-disk.webp', await box(dialog(p)));
  }, 2);
  for (const [name, step] of [['what-to-copy', /What to copy/], ['schedule', /Schedule/], ['cleanup', /Cleanup/]] as const) {
    shot(`archive/${name}`, async p => {
      await openArchive(p, false);
      await p.getByRole('button', { name: /^(Set up archive|Review and turn on)$/ }).click();
      await p.getByRole('list', { name: 'Setup steps' }).getByRole('button', { name: step }).click();
      await wait(500);
      await save(`archive/${name}.webp`, await area(p, [archiveCard(p)]));
    });
  }

  /* ── Import and linked folders ────────────────────────────────────────── */
  const ROOT = '/Volumes/Astro/Seestar';
  const FOLDERS = { '/Volumes/Astro': ['Seestar'], [ROOT]: ['Galaxies', 'Nebulae', 'Star clusters'] };
  const found = (objectId: string, name: string, type: string, constellation: string, magnitude: number, sessions: [string, number][]) => ({
    objectId, sourceName: objectId, fileCount: sessions.reduce((n, s) => n + s[1], 0), bytes: 3 * GB,
    sessions: sessions.map(([date, fileCount]) => ({ date, fileCount, bytes: GB, confidence: 'high', source: 'filename' })), unsortedCount: 0,
    catalogMatch: { objectId, name, type, constellation, magnitude, aliases: [] }, aliases: [], nicknames: [], dirPaths: [objectId], reassignable: true,
  });
  const SCAN = {
    rootPath: ROOT, objects: [
      found('M31', 'Andromeda Galaxy', 'Galaxy', 'And', 3.4, [['2026-09-10', 132], ['2026-09-11', 80]]),
      found('M42', 'Orion Nebula', 'Nebula', 'Ori', 4, [['2026-10-22', 148]]),
      found('NGC7000', 'North America Nebula', 'Nebula', 'Cyg', 4, [['2026-08-14', 96]]),
    ],
    unresolved: [], skipped: [], excludedFolders: [], containerDirs: [], disagreements: [], totals: { objects: 3, files: 456, bytes: 9 * GB }, truncated: false,
  };
  async function openImport(page: Page) {
    // The folders typed for an earlier picture would be offered as recent ones.
    await page.route('**/api/preferences/ui', r => r.fulfill(answer({})));
    await page.addInitScript(() => localStorage.removeItem('nebulis_import_recent_paths'));
    await page.setViewportSize({ width: 1400, height: 1100 });
    await go(page, '/library');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Upload Files' }).click();
    await dialog(page).getByRole('button', { name: /^Link Data/ }).waitFor();
  }
  async function toLinkFolder(page: Page) {
    await mockDisks(page, VOLUMES, FOLDERS);
    await mock(page, '**/api/library/sources/scan', SCAN);
    await mock(page, '**/api/library/sources', { sources: [] });
    await mockScopes(page, [SEESTAR]);
    await openImport(page);
    await dialog(page).getByRole('button', { name: /^Link Data/ }).click();
    await page.getByPlaceholder(/Astrophotography/).fill(ROOT);
    await page.getByRole('button', { name: 'Open' }).click();
    await dialog(page).getByText('Galaxies').waitFor();
  }
  async function toReview(page: Page) {
    await toLinkFolder(page);
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByRole('button', { name: 'Review', exact: true }).click();
    await page.getByLabel('Label for this link').fill('Seestar library');
  }
  shot('linked-folders/choose-way', async p => { await openImport(p); await save('linked-folders/choose-way.webp', await box(dialog(p))); }, 2);
  shot('linked-folders/choose-folder', async p => { await toLinkFolder(p); await save('linked-folders/choose-folder.webp', await box(dialog(p))); }, 2);
  shot('linked-folders/review', async p => { await toReview(p); await save('linked-folders/review.webp', await box(dialog(p))); }, 2);
  shot('linked-folders/keep-updated', async p => {
    await toReview(p);
    await p.getByRole('button', { name: 'Continue' }).click();
    await p.getByRole('radio', { name: /Ongoing/ }).check({ force: true });
    await wait(300);
    await save('linked-folders/keep-updated.webp', await box(dialog(p)));
  }, 2);
  shot('linked-folders/settings', async p => {
    const source = (id: string, label: string, rootPath: string, extra: object) => ({
      id, label, rootPath, enabled: true, lastScanAt: '2026-12-22T18:00:00Z', createdAt: '2026-08-20T10:00:00Z', fileCount: 456, objectCount: 3, bytes: 12.5 * GB,
      missingCount: 0, offline: false, refreshIntervalMin: null, telescopeId: null, opticalConfigId: null, ...extra,
    });
    await mock(p, '**/api/library/sources', { sources: [source('s1', 'Seestar library', ROOT, {}), source('s2', 'NAS archive', '/Volumes/NAS/Astro', { fileCount: 1280, objectCount: 22, bytes: 98 * GB, refreshIntervalMin: 1440, offline: true })] });
    await go(p, '/settings?tab=storage&section=linked');
    const card = p.getByText('NAS archive').locator('xpath=ancestor::*[self::section or contains(@class,"rounded-2xl")][1]');
    await save('linked-folders/settings.webp', await area(p, [card]));
  });
  const WIN = [{ path: 'C:\\', label: 'Local Disk (C:)', totalBytes: 900 * GB, freeBytes: 195 * GB, writable: true, external: false }, { path: 'D:\\', label: 'Astro Archive (D:)', totalBytes: 4000 * GB, freeBytes: 3117 * GB, writable: true, external: true }];
  const UNC = '\\\\NAS\\Astrophotography';
  for (const name of ['folder-picker', 'unc-path'] as const) {
    shot(`manual-import/${name}`, async p => {
      await mockDisks(p, WIN, { [UNC]: ['SeeStar S50', 'Dwarf 3', '_archive'] }, '\\');
      await openImport(p);
      await dialog(p).getByRole('button', { name: /^Link Data/ }).click();
      await dialog(p).getByText(/Astro Archive/).waitFor();
      if (name === 'unc-path') {
        await p.getByPlaceholder(/Astrophotography/).fill(UNC);
        await p.getByRole('button', { name: 'Open' }).click();
        await dialog(p).getByText('SeeStar S50').waitFor();
      }
      await save(`manual-import/${name}.webp`, await box(dialog(p)));
    }, 2);
  }

  /* ── Adding a telescope ───────────────────────────────────────────────── */
  async function openConnect(page: Page, kind?: string) {
    await mockScopes(page, []);
    await mock(page, '**/api/telescopes/drives', { drives: [] });
    await mock(page, '**/api/telescopes/test-connection', { connected: true, objectCount: 209 });
    await page.setViewportSize({ width: 1400, height: 1200 });
    await go(page, '/settings?tab=hardware');
    await page.getByRole('button', { name: /Add smart telescope/i }).first().click();
    if (kind) await dialog(page).getByLabel(/Telescope Type/).selectOption(kind).catch(() => dialog(page).getByRole('button', { name: /Other/ }).first().click());
    await dialog(page).getByRole('button', { name: 'Next' }).click();
    await wait(400);
  }
  shot('telescopes/wifi-hostname-test', async p => {
    await openConnect(p);
    await dialog(p).getByLabel(/Hostname/).fill('seestar.local');
    await dialog(p).getByRole('button', { name: 'Test Connection' }).click();
    await dialog(p).getByText(/Found 209/).waitFor();
    await save('telescopes/wifi-hostname-test.webp', await box(dialog(p)));
  }, 2);
  shot('telescopes/usb-path-typed', async p => {
    await openConnect(p);
    await dialog(p).getByRole('button', { name: 'USB cable' }).click();
    await dialog(p).getByPlaceholder(/EMMC Images or/).fill('/Volumes/EMMC Images');
    await save('telescopes/usb-path-typed.webp', await box(dialog(p)));
  }, 2);
  shot('telescopes/other-smb-share', async p => {
    await openConnect(p, 'other');
    await dialog(p).getByLabel(/Hostname/).fill('192.168.1.50');
    const share = dialog(p).getByLabel(/SMB Share Name/);
    if (!(await share.isVisible())) await dialog(p).getByRole('button', { name: /Advanced share settings/ }).click();
    await share.fill('Astronomy');
    await save('telescopes/other-smb-share.webp', await box(dialog(p)));
  }, 2);

  /* ── Single sign-on and plugins ───────────────────────────────────────── */
  const OIDC = {
    enabled: true, issuerUrl: 'https://auth.example.com/application/o/nebulis', clientId: 'nebulis', publicBaseUrl: 'https://nebulis.example.com', buttonLabel: 'Authentik',
    scopes: 'openid profile email', autoCreate: false, matchByEmail: false, accountsWithoutEmail: 0, hasClientSecret: true,
    redirectUri: 'https://nebulis.example.com/api/v1/auth/oidc/callback', insecureIssuer: false,
  };
  async function openSso(page: Page) {
    await mock(page, '**/api/auth/status', { hasUsers: true, userCount: 2, requiresSetup: false, oidc: { enabled: true, label: 'Authentik' } });
    await mock(page, '**/api/auth/oidc/settings', OIDC);
    await mock(page, '**/api/auth/oidc/identities', [{ id: 'i1', issuer: OIDC.issuerUrl, email: 'you@example.com', createdAt: 1, lastLoginAt: Date.UTC(2026, 10, 26, 3) }]);
    await go(page, '/settings?tab=account&section=sso');
  }
  const cardOf = (h: Locator) => h.locator('xpath=ancestor::*[self::section or contains(@class,"rounded-2xl")][1]');
  shot('sso/settings', async p => { await openSso(p); await save('sso/settings.webp', await area(p, [cardOf(p.getByRole('heading', { name: 'Single sign-on (OIDC)' }))])); });
  shot('sso/your-sign-in', async p => { await openSso(p); await save('sso/your-sign-in.webp', await area(p, [cardOf(p.getByRole('heading', { name: 'Your sign-in' }))])); });
  shot('sso/login', async p => {
    await mock(p, '**/api/auth/status', { hasUsers: true, userCount: 2, requiresSetup: false, oidc: { enabled: true, label: 'Authentik' } });
    // Signed out for every call, as on a new computer. With only some calls refused the page keeps signing in and out.
    await p.route(u => /^\/api\/(?!(v1\/)?auth\/status)/.test(u.pathname), r => r.fulfill({ status: 401, contentType: 'application/json', body: '{"ok":false,"data":null,"error":{"code":"AUTH_REQUIRED","message":"Sign in"}}' }));
    await p.addInitScript(() => localStorage.removeItem('nebulis_auth_token'));
    await go(p, '/');
    const link = p.getByRole('link', { name: 'Sign in with Authentik' });
    await link.waitFor();
    await wait(2500);
    await link.waitFor();
    // The page checks the login again and redraws the form, so the picture is cut from the page instead of the element.
    const form = await link.evaluate(el => { const r = el.closest('.rounded-2xl, .rounded-3xl, [role=dialog]')!.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
    await redact(p);
    await save('sso/login.webp', await p.screenshot({ type: 'png', clip: form }));
  }, 2);
  shot('plugins/consent', async p => {
    await mock(p, '**/api/plugins', []);
    await mock(p, '**/api/plugins/preview', { installed: false, manifest: {
      apiVersion: 1, id: 'night-review', name: 'Night review', version: '0.3.0', description: 'Reads each night after import and writes a short review of its frames.', author: 'Example Astro Tools',
      homepage: null, baseUrl: 'http://night-review:8787', health: null,
      scopes: [{ scope: 'library:read', reason: 'Read your nights and their frame analysis to review them' }, { scope: 'location:read', reason: 'Name the site on each review' }],
    } });
    await go(p, '/settings?tab=plugins');
    await p.getByRole('button', { name: /Add a plugin/i }).click();
    await p.locator('main input:not([type=checkbox]):not([type=search])').last().fill('http://night-review:8787/nebulis-plugin.json');
    await p.getByRole('button', { name: 'Read the manifest' }).click();
    await p.getByText('Night review').first().waitFor();
    await wait(400);
    await save('plugins/consent.webp', await area(p, [cardOf(p.getByRole('button', { name: 'Install', exact: true }))]));
  });

  /* ── An ASIAIR's night, live ──────────────────────────────────────────── */
  async function openAsiair(page: Page, state: 'capturing' | 'centering' | 'flip') {
    const now = Date.now();
    const at = (min: number) => new Date(now - min * MIN).toISOString();
    const event = (min: number, type: string, message: string, data: object = {}) => ({ at: at(min), type, target: 'M 31', message, data });
    const calm = [
      event(6, 'filter', 'Switch filter', { from: 'SII', to: 'H' }), event(25, 'autofocus', 'Auto focus succeeded', { position: 9283, temperatureC: 4.2 }), event(27, 'shooting', 'Shooting', { count: 60, exposureSec: 180, frameType: 'light' }),
      event(33, 'rotate', 'Rotate', { fromDeg: 229.1, toDeg: 230.4 }), event(88, 'guide_calibrated', 'Guiding calibrated'), event(118, 'guide_lost', 'Guide star lost'), event(149, 'autofocus', 'Auto focus succeeded', { position: 9291, temperatureC: 5.1 }), event(158, 'target', 'Target M 31'),
    ];
    const recent = state === 'capturing' ? calm
      : state === 'flip' ? [event(0, 'flip', 'Meridian flip started'), ...calm]
      : [0, 1, 2, 3].map(m => event(m, 'center_failed', 'Plate solve failed', { reason: 'plate solve failed' })).concat(calm);
    const guiding = state === 'capturing';
    await mockScopes(page, [RIG, SEESTAR]);
    await mock(page, '**/api/telescopes/*/asiair/conditions', {
      siteName: 'Backyard', hourAt: at(20), cloudCover: 6, humidity: 58, temperatureC: 4, dewPointC: -3, dewMarginC: 7, dewRisk: 'none', windKmh: 7, seeing: 3, units: { temperature: 'C', wind: 'kmh' }, darkEnd: null, timezone: 'America/Denver',
      moon: { illumination: 22, altitudeDeg: -14, up: false, separationDeg: null, verdict: null },
    });
    await mock(page, '**/api/telescopes/*/asiair/live', {
      host: '192.168.1.40',
      imager: { connected: true, error: null, temperatureC: -10, coolerPowerPct: 41, signalDbm: -56, firmware: 1271, piTempC: 47, piWarning: null, rotatorDeg: 230.4, updatedAt: now - 2000, lastAlert: null },
      guider: {
        connected: true, error: null, appState: guiding ? 'Guiding' : 'Stopped', appStateAt: now - 24 * MIN, settling: false, pixelScale: 3.9,
        recent: { rmsRa: 0.42, rmsDec: 0.38, rmsTotal: 0.57, steps: 200, starLost: 0 },
        steps: Array.from({ length: 200 }, (_, i) => [now - (200 - i) * 3000, wobble(i) * 1.5, wobble(i + 900) * 1.3, 0]), lastStarLostAt: now - 118 * MIN, lastSettle: { at: now - 24 * MIN, ok: true, error: null }, lastDitherAt: now - 6 * MIN, lastAlert: null,
      },
      plan: {
        night: '2026-12-22', target: 'M 31', running: true, batch: { count: 60, exposureSec: 180, frameType: 'Light', done: 42 }, lastFrameAt: at(1), lastLineAt: at(0), lights: 42, integrationSec: 7560,
        lastAutofocus: { at: at(25), position: 9283, temperatureC: 4.2 }, flips: state === 'flip' ? 1 : 0, lastFlipAt: state === 'flip' ? at(0) : null, problems: state === 'centering' ? 4 : 1,
        mount: { raHours: 0.712, decDeg: 41.27, solved: true, at: at(32), tracking: true, home: false }, filter: 'H', rotatorDeg: 230.4, recent,
      },
      rig: {
        progress: { target: 'M 31', targetIndex: 1, targets: 2, frameType: 'Light', done: 42, total: 60, planDone: 42, planTotal: 120, at: now - MIN },
        sequence: { state: 'running', error: null, at: now - 158 * MIN },
        exposure: guiding ? { page: 'autorun', tag: 'H', seconds: 180, startedAt: now - 118_000, state: 'running' } : null,
        lastFile: { name: 'Light_M31_180.0s_H_0042.fit', at: now - MIN },
        solve: state === 'centering' ? { at: now - 5000, ok: false, stars: 9, error: 'Plate solve failed', failsInRow: 3 } : { at: now - 32 * MIN, ok: true, stars: 412, error: null, failsInRow: 0 },
        goto: state === 'capturing' ? null : { kind: state === 'flip' ? 'flip' : 'center', state: 'running', attempts: state === 'flip' ? 1 : 4, error: null, at: now - 20_000 },
        lastFlipAt: null, autofocus: { state: 'complete', position: 9283, hfd: 1.92, at: now - 25 * MIN }, focuserPosition: 9283, filterSlot: 1, rotatorTargetDeg: 230.4,
        mount: { raHours: 0.712, decDeg: 41.27, tracking: state !== 'flip', slewing: state !== 'capturing', home: false, at: now - 1000 },
      },
      now, pierSide: { side: 'East', at: at(158) }, logReadAt: now - 4000, heard: {},
    });
    await go(page, `/control/${RIG.id}`);
    await page.getByRole('heading', { name: /events/i }).waitFor();
  }
  for (const state of ['capturing', 'centering', 'flip'] as const) {
    shot(`asiair-night/control-${state}`, async p => { await openAsiair(p, state); await save(`asiair-night/control-${state}.webp`, await tall(p, 831)); });
  }
  shot('asiair-night/alert-choice', async p => {
    await p.setViewportSize({ width: 1400, height: 1500 });
    await go(p, '/settings?tab=alerts');
    await p.getByRole('button', { name: 'Add channel' }).first().click();
    const d = dialog(p);
    const during = d.getByRole('button', { name: /while|during|imaging/i }).first();
    if (!(await d.getByRole('checkbox', { name: /ASIAIR/ }).isVisible().catch(() => false))) await during.click();
    const choice = d.getByRole('checkbox', { name: /ASIAIR/ });
    await choice.check();
    const row = choice.locator('xpath=ancestor::label[1]');
    await save('asiair-night/alert-choice.webp', await area(p, [row.locator('xpath=preceding::label[1]'), row, row.locator('xpath=following::label[1]')], 10));
  }, 2);

  /* ── DWARF 3 ──────────────────────────────────────────────────────────── */
  const DWARF_INFO = {
    id: 'dwarf-1', name: 'DWARF 3', kind: 'dwarf-3', modelLabel: 'DWARF 3', host: '192.168.1.50', exposures: [15, 30, 60, 90, 120], gainMin: 0, gainMax: 200, gainStep: 10,
    gains: [0, 20, 40, 60, 80, 100], filters: ['VIS', 'Astro', 'HO'], fieldTested: true,
  };
  shot('dwarf/planner-run', async p => {
    // 20:00 in the made-up site's zone, never in this computer's.
    const start = new Date(); start.setUTCHours(3, 0, 0, 0); if (start.getTime() < Date.now() + 30 * MIN) start.setDate(start.getDate() + 1);
    const blocks = ([[1, 'Pelican Nebula', 'IC5070', 0, 90], [2, 'Andromeda Galaxy', 'M31', 95, 110], [3, 'Orion Nebula', 'M42', 210, 90]] as const).map(([id, objectName, objectId, from, len]) => {
      const s = new Date(start.getTime() + from * MIN); const e = new Date(s.getTime() + len * MIN);
      return { id, objectId, objectName, ra: 5.58, dec: 5.4, startTime: s.toISOString(), endTime: e.toISOString(), notes: '', framingSetup: null, filter: objectId === 'M31' ? 'Astro' : 'HO', exposureSec: 60, gain: 60, telescopeId: 'dwarf-1', createdAt: s.toISOString(), updatedAt: s.toISOString() };
    });
    await mockScopes(p, [DWARF]);
    await p.route('**/api/planned-sessions**', r => r.fulfill(answer(blocks)));
    await mock(p, '**/api/planned-sessions/dwarf-telescopes', [DWARF_INFO]);
    await mock(p, '**/api/planned-sessions/dwarf-export/preview', {
      scheduleId: 's1', scheduleName: 'Nebulis', startSec: Date.parse(blocks[0].startTime) / 1000, endSec: Date.parse(blocks[2].endTime) / 1000,
      tasks: blocks.map(b => ({ blockId: b.id, objectName: b.objectName, startSec: Date.parse(b.startTime) / 1000, endSec: Date.parse(b.endTime) / 1000, exposure: { sec: 60, index: 162, name: '60' }, gain: 60, ...(b.objectId === 'M31' ? { count: 104, filter: { index: 1, name: 'Astro', label: 'Astro' } } : { count: 85, filter: { index: 2, name: 'HO', label: 'HO' } }), hash: `h${b.id}` })),
      errors: [], warnings: [{ code: 'low-altitude', blockId: 1, objectName: 'Pelican Nebula', data: { minAlt: 22, siteMinAlt: 25 } }], telescope: DWARF_INFO, siteName: 'Backyard',
    });
    await go(p, '/planner');
    await p.getByRole('button', { name: 'Run', exact: true }).click();
    await dialog(p).getByText('Orion Nebula').waitFor();
    await wait(1200);
    await save('dwarf/planner-run.webp', await view(p));
  });
  shot('dwarf/control', async p => {
    await mockScopes(p, [SEESTAR, DWARF]);
    await mock(p, '**/api/planned-sessions/dwarf-telescopes', [DWARF_INFO]);
    const task = (name: string, startTime: string, endTime: string, filter: string, count: number) => ({ name, startTime, endTime, state: 0, filter, exposureSec: 60, gain: 60, count });
    await mock(p, '**/api/planned-sessions/dwarf-schedules**', [{
      scheduleId: 's1', name: 'Nebulis 2026-12-24', state: 0, result: 0, startTime: '2026-12-25T03:00:00Z', endTime: '2026-12-25T08:00:00Z', locked: false, fromNebulis: true,
      tasks: [task('Pelican Nebula', '2026-12-25T03:00:00Z', '2026-12-25T04:30:00Z', 'HO', 85), task('Andromeda Galaxy', '2026-12-25T04:35:00Z', '2026-12-25T06:25:00Z', 'Astro', 104), task('Orion Nebula', '2026-12-25T06:30:00Z', '2026-12-25T08:00:00Z', 'HO', 85)],
    }]);
    await go(p, '/control/dwarf-1');
    await p.getByText('Orion Nebula').first().waitFor();
    await save('dwarf/control.webp', await tall(p, 620));
  });

  /* ── Control: the Storage card on Setup ───────────────────────────────── */
  shot('control/setup-storage', async p => {
    await mockScopes(p, [SEESTAR]);
    const config = { syncAfterPlanTarget: false, syncAfterManualRun: false, syncSubFrames: false, keepFramesSaved: true, autoDeleteSubFrames: false };
    await mock(p, '**/api/telescopes/seestar-1/control/sync-settings', { config, defaults: config, frameSaving: null });
    await mock(p, '**/api/telescopes/seestar-1/control/log/settings', { keepDays: 365 });
    await go(p, '/control/seestar-1?tab=setup');
    const card = p.getByRole('heading', { name: 'Storage', exact: true }).locator('xpath=ancestor::section[1]');
    await card.waitFor();
    await wait(600);
    await save('control/setup-storage.webp', await box(card));
  }, 2);

  /* ── A rig: its setup and its trends ──────────────────────────────────── */
  async function openSetup(page: Page) {
    await mockScopes(page, [RIG]);
    await page.setViewportSize({ width: 1400, height: 1900 });
    await go(page, '/settings?tab=hardware');
    await page.getByRole('button', { name: /^Edit/ }).first().click();
    await dialog(page).getByRole('tab', { name: 'Setup' }).or(dialog(page).getByRole('button', { name: 'Setup' })).first().click();
    await dialog(page).getByText('Optical configurations').waitFor();
    await wait(500);
  }
  shot('rig-setup/tab-setup', async p => { await openSetup(p); await save('rig-setup/tab-setup.webp', await box(dialog(p))); });
  shot('rig-setup/optical-configs-edit', async p => {
    await openSetup(p);
    await dialog(p).getByRole('button', { name: 'Edit', exact: true }).last().click();
    await wait(400);
    await save('rig-setup/optical-configs-edit.webp', await box(dialog(p).getByText('Optical configurations').locator('xpath=ancestor::*[contains(@class,"rounded-xl")][1]')));
  });
  const nights = [8, 9, 10, 11, 12].flatMap(month => [2, 7, 11, 16, 22, 27].map(day => `2026-${String(month).padStart(2, '0')}-${String(day - (month === 12 ? 1 : 0)).padStart(2, '0')}`)).slice(0, 28);
  const MAINTENANCE = [
    { id: 'm2', telescopeId: 'rig-1', date: '2026-11-20', kind: 'balance', note: 'Rebalanced after adding the rotator', night: null, createdAt: '2026-11-20T18:00:00Z' },
    { id: 'm1', telescopeId: 'rig-1', date: '2026-10-20', kind: 'cleaning', note: 'Front lens and sensor window', night: null, createdAt: '2026-10-20T18:00:00Z' },
  ];
  async function openTrends(page: Page) {
    await mockScopes(page, [RIG]);
    await mock(page, '**/api/telescopes/*/trends', {
      telescopeId: 'rig-1', configs: [{ id: 'cfg-1', name: 'Native', focalLengthMm: 600 }, { id: 'cfg-2', name: '0.8x reducer', focalLengthMm: 480 }], maintenance: MAINTENANCE,
      nights: nights.map((night, i) => ({
        night, configId: i < 21 ? 'cfg-1' : 'cfg-2', focalMm: i < 21 ? 600 : 480,
        frames: { count: 90 + ((i * 17) % 60), fwhmArcsec: 2.6 + wobble(i) * 0.7 + (i % 11 === 7 ? 0.9 : 0), elongation: 1.14 + wobble(i + 40) * 0.09 + (i > 25 ? 0.05 : 0), stars: 900 + i * 4, score: 82, bad: 4 + (i % 7) * 3, flags: { soft: (i * 5) % 9, spots: i % 4 === 0 ? 3 : 0, clouds: i % 6 === 2 ? 22 : 1, trails: i > 24 ? 9 : 2 } },
        weather: { humidity: 55 + wobble(i + 7) * 40, temperature: 16 - i * 0.5, dewPoint: 6 - i * 0.4 },
        guiding: { rmsArcsec: (i > 24 ? 0.98 : 0.56) + wobble(i + 90) * 0.12, frames: 4000, dropped: i > 24 ? 140 : 12, losses: i > 24 ? 14 + i % 5 : i % 3 },
      })),
      focus: {
        points: nights.flatMap((night, i) => [0, 1].map(k => { const temperatureC = 16 - i * 0.5 - k * 2; return { source: 'asiair', night, configId: i < 21 ? 'cfg-1' : 'cfg-2', at: `${night}T0${2 + k * 3}:00:00Z`, position: Math.round(9000 + temperatureC * 6 + wobble(i * 2 + k) * 190), temperatureC, bestSize: 1.9 }; })),
        fits: [{ configId: 'cfg-1', slope: 6.2, intercept: 9002, r2: 0.18, points: 42 }, { configId: 'cfg-2', slope: 5.4, intercept: 9004, r2: 0.91, points: 18 }],
      },
    });
    await page.setViewportSize({ width: 1400, height: 1240 });
    await go(page, `/telescopes/${RIG.id}/trends`);
    await page.getByRole('heading', { name: 'Diagnosis' }).waitFor();
  }
  shot('rig-trends/trends-page', async p => { await openTrends(p); await save('rig-trends/trends-page.webp', await tall(p, 1240)); });
  shot('rig-trends/diagnosis', async p => { await openTrends(p); await save('rig-trends/diagnosis.webp', await area(p, [cardOf(p.getByRole('heading', { name: 'Diagnosis' }))])); });
  shot('rig-trends/maintenance', async p => { await openTrends(p); await save('rig-trends/maintenance.webp', await area(p, [cardOf(p.getByRole('heading', { name: 'Maintenance' }))])); });
  shot('frames/calibration-needs', async p => {
    const need = (kind: string, exposureSec: number, frames: number, list: [string, string, string, number][]) => ({
      kind, camera: 'ZWO ASI2600MM Pro', telescope: 'Refractor', focalLengthMm: 480, binning: 1, exposureSec: kind === 'flat' ? null : exposureSec, gain: 100, offset: 50, sensorTempC: -10,
      filter: kind === 'flat' ? 'H' : null, cameraAngleDeg: kind === 'flat' ? 230 : null, frames, nights: list.map(([objectId, objectName, night, n]) => ({ objectId, objectName, night, frames: n })),
    });
    await mock(p, '**/api/library/calibrations/needs**', {
      since: '2026-11-23', days: 30, nights: 9, warnings: [], needs: [
        need('dark', 180, 264, [['NGC869', 'Double Cluster', '2026-12-01', 120], ['M31', 'Andromeda Galaxy', '2026-12-02', 144]]),
        need('flat', 0, 170, [['M31', 'Andromeda Galaxy', '2026-12-02', 170]]), need('dark', 120, 96, [['M42', 'Orion Nebula', '2026-12-12', 96]]),
      ],
    });
    await go(p, '/calibrations');
    const h = p.getByRole('heading', { name: "What's missing" });
    await h.waitFor();
    await save('frames/calibration-needs.webp', await area(p, [h.locator('xpath=ancestor::section[1]')]));
  });

  /* ── The logbook ──────────────────────────────────────────────────────── */
  const entry = (id: number, night: string, at: string, kind: string, body: string, objectId: string | null, source: string | null = null) => ({
    id: `e${id}`, night, objectId, filePath: null, title: '', body, checklist: [], attachments: [], kind, at, source, createdAt: at, updatedAt: at,
  });
  const journal = (object: string, days: string[]) => days.flatMap((night, d) => {
    const later = (h: number, m: number) => new Date(Date.parse(`${night}T00:00:00Z`) + 86_400_000 + (h * 60 + m) * MIN).toISOString();
    const all = [
      entry(d * 10 + 1, night, later(2, 5), 'observation', 'Clear and steady. Milky Way visible to the horizon.', null),
      entry(d * 10 + 2, night, later(3, 22), 'problem', 'Guide star lost', object, 'asiair'),
      entry(d * 10 + 3, night, later(4, 24), 'problem', 'Autofocus failed: too few stars', object, 'asiair'),
      entry(d * 10 + 4, night, later(5, 40), 'note', 'Turned the dew heater up to 60%.', object),
      entry(d * 10 + 5, night, later(7, 10), 'problem', 'Thin clouds for 15 minutes', object),
    ];
    return d === 0 ? all : all.slice(0, 5 - d);
  });
  const mockJournal = async (page: Page, object: string, days: string[]) => page.route(/\/api\/journal(\?|$)/, r => {
    const q = new URL(r.request().url()).searchParams;
    return r.fulfill(answer(journal(object, days).filter(e => (!q.get('night') || e.night === q.get('night')) && (!q.get('kind') || e.kind === q.get('kind')))));
  });
  shot('logbook/logbook-page', async p => { await mockJournal(p, 'M31', ['2026-12-12', '2026-12-02', '2026-12-01']); await go(p, '/logbook'); await save('logbook/logbook-page.webp', await tall(p, 811)); });
  shot('reports/print-logbook', async p => { await mockJournal(p, 'M31', ['2026-12-12', '2026-12-02', '2026-12-01']); await go(p, '/print/logbook'); await save('reports/print-logbook.webp', await tall(p, 811)); });

  /** M16's newest night with frames, calibration, a logbook and what the rig wrote down. */
  async function openNight(page: Page, tab?: RegExp) {
    const href = await latestNight(page);
    const [, object, date] = /observations\/([^/]+)\/([^/?]+)/.exec(href)!;
    await mockFrames(page, object, date);
    await mockStackingExport(page, object, date);
    await mockJournal(page, object, [date.slice(0, 10)]);
    const t0 = Date.parse(`${date.slice(0, 10)}T00:00:00Z`) + 86_400_000 + 2 * 3_600_000;
    const iso = (min: number) => new Date(t0 + min * MIN).toISOString();
    const ev = (min: number, type: string, message: string, data: object = {}) => ({ at: iso(min), type, target: object, objectId: object, message, data });
    const run = (start: number, len: number, side: string) => ({
      startAt: iso(start), endAt: iso(start + len), pierSide: side, frames: len * 20, dropped: 6, rmsRa: 0.44, rmsDec: 0.39, rmsTotal: 0.59, peakRa: 1.9, peakDec: 1.6,
      samples: Array.from({ length: len * 4 }, (_, i) => [i * 15, wobble(i + start) * 1.7, wobble(i + start + 500) * 1.4, i % 97 === 60 ? 1 : 0, i < 3 ? 1 : 0]),
    });
    await mock(page, '**/capture-log', { nights: [{
      telescopeId: 'rig-1', telescopeName: 'Refractor', night: date.slice(0, 10), targets: [{ target: object, objectId: object, firstAt: iso(12), lastAt: iso(300), lights: 88, exposureSec: 88 * 180 }],
      events: [ev(4, 'center', 'Mount slews to target position'), ev(8, 'autofocus', 'Auto focus succeeded', { position: 9283, temperatureC: 9.1 }), ev(82, 'guide_lost', 'Guide star lost'), ev(130, 'autofocus', 'Auto focus succeeded', { position: 9270, temperatureC: 7.4 }), ev(150, 'flip', 'Meridian flip succeeded'), ev(240, 'autofocus', 'Auto focus succeeded', { position: 9258, temperatureC: 6 })],
      guideRuns: [run(10, 138, 'East'), run(156, 144, 'West')],
      summary: { lights: 88, flats: 20, autofocus: 3, autofocusFailed: 0, flips: 1, problems: 1, rmsRa: 0.44, rmsDec: 0.39, rmsTotal: 0.59, guideFrames: 5640, guideDropped: 12 },
    }] });
    await page.setViewportSize({ width: 1400, height: 1500 });
    await go(page, href.slice(href.indexOf('/observations')));
    if (tab) { await page.getByRole('tab', { name: tab }).click(); await wait(900); }
    return { object, date };
  }
  /** The tab bar and what is under it. */
  async function underTabs(page: Page, height: number) {
    const bar = page.getByRole('tablist').last();
    await redact(page);
    const b = (await bar.boundingBox())!;
    return page.screenshot({ type: 'png', clip: { x: 0, y: Math.max(0, b.y - 10), width: 1400, height } });
  }
  shot('asiair-night/telescope-log', async p => { await openNight(p, /Telescope log/); await save('asiair-night/telescope-log.webp', await underTabs(p, 640)); });
  shot('logbook/night-logbook', async p => { await openNight(p, /Logbook/); await save('logbook/night-logbook.webp', await underTabs(p, 560)); });
  shot('rig-setup/night', async p => {
    await mockScopes(p, [RIG]);
    const { object, date } = await openNight(p);
    // Registered after the night's own sample answers, so this one is used.
    await patch(p, /\/api\/library\/observations\/[^/]+\/[^/?]+(\?|$)/, d => {
      const o = d as { files?: { fileType: string }[] };
      const files = o.files ?? [];
      const subs = files.some(f => f.fileType === 'sub') ? files : [...files, ...files.slice(0, 1).map(f => ({ ...f, fileType: 'sub' }))];
      return { ...o, telescopeId: 'rig-1', telescopeName: 'Refractor', optics: { configId: 'cfg-2', configName: '0.8x reducer', focalLengthMm: 480, source: 'fits', fileFocalMm: 480, fileCamera: 'ZWO ASI2600MM Pro' }, files: subs.map(f => (f.fileType === 'sub' ? { ...f, filter: 'H' } : f)) };
    });
    await go(p, `/observations/${object}/${date}`);
    await p.getByText(/Esprit 100ED/).first().waitFor();
    // The picture and the title column: the chart beside them is not what this step is about.
    const title = p.locator('h1').first();
    const card = (await title.locator('xpath=ancestor::*[contains(@class,"rounded-2xl") or contains(@class,"rounded-3xl")][last()]').boundingBox())!;
    const chart = (await p.getByText('That night', { exact: true }).first().boundingBox())!;
    await redact(p);
    await save('rig-setup/night.webp', await p.screenshot({ type: 'png', clip: { x: card.x, y: card.y, width: chart.x - card.x - 48, height: card.height - 68 } }));
  });
  shot('rig-trends/night-maintenance', async p => {
    await mockScopes(p, [RIG]);
    await openNight(p, /Telescope log/);
    await p.getByRole('button', { name: /Log maintenance/ }).click();
    await wait(400);
    await save('rig-trends/night-maintenance.webp', await box(dialog(p)));
  }, 2);
  shot('reports/print-night', async p => {
    const { object, date } = await openNight(p);
    await go(p, `/print/night/${object}/${date}`);
    await save('reports/print-night.webp', await tall(p, 1313));
  });

  /** The object page's Nights, the newest three with sub-frames and logbook entries. */
  async function objectNights(page: Page) {
    const href = await latestNight(page);
    const [, object, date] = /observations\/([^/]+)\/([^/?]+)/.exec(href)!;
    const dates = await page.locator(`a[href*="/observations/${object}/"]`).evaluateAll(as => [...new Set(as.map(a => /observations\/[^/]+\/([^/?]+)/.exec(a.getAttribute('href') ?? '')?.[1].slice(0, 10) ?? ''))].filter(Boolean));
    await mockFrames(page, object, date);
    await mockStackingExport(page, object, date);
    await mockJournal(page, object, dates.slice(0, 3));
    // Every night has raw frames, graded, for the kept and calibration columns.
    await patch(page, /\/api\/library\/observations(\?|$)/, d => (d as { objectId: string }[]).map(o => (o.objectId === object ? { ...o, subFrameCount: 24 } : o)));
    await patch(page, new RegExp(`/api/library/objects/${object}/media\\?`), d => { const m = d as { groups?: { subCount: number; date?: string | null }[] }; return { ...m, groups: m.groups?.map(g => (g.date ? { ...g, subCount: 94 } : g)) }; });
    await page.route(/\/frame-analysis\/nights/, r => r.fulfill(answer({ objectId: object, nights: (new URL(r.request().url()).searchParams.get('dates') ?? '').split(',').map((d, n) => ({
      date: d, total: 94, measured: 94, pending: 0, failures: {}, graded: true,
      frames: Array.from({ length: 94 }, (_, i) => ({ path: `/${d}/${i}`, review: null, verdict: i % 31 === n + 4 ? { grade: 'bad', flags: ['clouds'] } : { grade: 'good', flags: [] } })),
    })) })));
    const set = (type: string, name: string) => ({ type, name, scope: null, folderName: name, key: `${type}-${name}`, source: 'matched', fileCount: 20, bytes: 1_000_000, exposureSec: 30, gain: 80, binning: 1, sensorTempC: -10, filter: null, capturedAt: '2026-09-01T00:00:00Z', isExpired: false });
    await page.route('**/stacking-export/plan', r => {
      const nights = (r.request().postDataJSON() as { dates: string[] }).dates;
      const groups = nights.map((night, i) => ({
        id: `g${i}`, night, filter: 'LP', exposureSec: 30, gain: 80, binning: 1, sensorTempC: -10, camera: null, telescope: 'Seestar', precalibrated: false, frames: 94, kept: 91, bytes: 750_000_000,
        dark: set('dark', 'Darks 30s g80'), flat: i === 0 ? null : set('flat', 'Flats LP'), flatDark: null, bias: set('bias', 'Bias g80'), issues: i === 0 ? [{ code: 'no_flat', severity: 'error', params: { filter: 'LP' } }] : [],
      }));
      return r.fulfill(answer({ objectId: object, nights, includeNotKept: false, precalibrated: false, groups, unmeasuredByNight: {}, totals: { lights: 182, excluded: 6, calibrationFrames: 100, bytes: 1_500_000_000, errors: 1, warnings: 0 } }));
    });
    return object;
  }
  shot('logbook/nights-marks', async p => {
    const object = await objectNights(p);
    await go(p, `/object/${object}`);
    await p.getByRole('tab', { name: /^Nights/ }).click();
    await wait(900);
    await p.setViewportSize({ width: 1400, height: 1500 });
    await wait(500);
    await save('logbook/nights-marks.webp', await underTabs(p, 420));
  });
  shot('reports/print-object', async p => { const object = await objectNights(p); await go(p, `/print/object/${object}`); await save('reports/print-object.webp', await tall(p, 760)); });
  shot('reports/object-story', async p => {
    await go(p, '/print/story/M16');
    await p.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth > 0));
    await save('reports/object-story.webp', await tall(p, 1040));
  });
  shot('integration/snr', async p => {
    const f = (filter: string, frames: number, exposureSec: number, snr: number, hoursLeft: number) => ({ filter, snr, goal: 100, hoursLeft, frames, measuredFrames: frames, exposureSec, perHour: 30 });
    const list = [f('Ha', 140, 56_700, 209, 0), f('OIII', 143, 59_100, 139, 0), f('SII', 104, 44_700, 88, 3.7)];
    await mock(p, '**/api/library/objects/*/integration/snr**', { objectId: 'M16', goal: 100, filters: list });
    await mock(p, '**/api/library/objects/*/integration/filters**', { objectId: 'M16', totalFrames: 387, totalExposureSec: 160_500, unreadableFrames: 0, filters: list.map(x => ({ filter: x.filter, frames: x.frames, exposureSec: x.exposureSec, goalSec: 54_000, nights: [{ date: '2026-07-02', frames: x.frames, exposureSec: x.exposureSec }] })) });
    await go(p, '/object/M16');
    await p.getByRole('tab', { name: /^Nights/ }).click();
    await p.getByText(/Signal-to-noise 209/).waitFor();
    await save('integration/snr.webp', await area(p, [cardOf(p.getByText(/Signal-to-noise 209/))], 0));
  }, 2);

  /* ── Retrospective ────────────────────────────────────────────────────── */
  async function openSeason(page: Page) {
    const wanted = ['M31', 'M16', 'M42', 'M51', 'M27', 'M33', 'M13', 'M101', 'M8', 'M45'];
    const seen: { id: string; name: string; type: string | null; url: string }[] = [];
    await go(page, '/library');
    const reply = await page.evaluate(async () => { const r = await fetch('/api/library/objects'); return { status: r.status, text: await r.text() }; });
    if (reply.status !== 200) throw new Error(`the library answered ${reply.status}: ${reply.text.slice(0, 160)}`);
    const all = (JSON.parse(reply.text) as { data: { id: string; name?: string; type?: string; thumbnailUrl?: string }[] }).data;
    for (const id of wanted) {
      const o = all.find(x => x.id === id);
      if (o && seen.length < 5) seen.push({ id, name: o.name ?? id, type: o.type ?? null, url: o.thumbnailUrl ?? `/api/library/objects/${id}/thumbnail` });
    }
    if (seen.length < 4) throw new Error('too few objects in the library for the season picture');
    const hours = [38, 31, 27, 22, 9];
    const objects = seen.map((o, i) => ({ objectId: o.id, name: o.name, catalogId: o.id, type: o.type, exposureSec: hours[i] * 3600, frames: hours[i] * 24, nights: 9 - i, firstNight: '2026-03-14', lastNight: '2026-11-20', isNew: i !== 1, finished: i < 3, thumbnailUrl: o.url }));
    const months = [4, 6, 9, 5, 3, 2, 8, 19, 27, 23, 14, 7].map((h, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, exposureSec: h * 3600, nights: Math.ceil(h / 4) }));
    await mock(page, /\/api\/season\?/, {
      from: '2026-01-01', to: '2026-12-31', totals: { exposureSec: 127 * 3600, frames: 3048, nights: 38, objects: objects.length, newObjects: 4, finishedObjects: 3, finishedNotImaged: 0, images: 4 }, unreadableFrames: 0, weatherStatus: 'ok', months,
      byTelescope: [{ telescopeId: 'rig-1', name: 'Refractor', exposureSec: 82 * 3600, nights: 21 }, { telescopeId: 'seestar-1', name: 'Seestar', exposureSec: 45 * 3600, nights: 17 }],
      byFilter: [{ filter: 'H', exposureSec: 58 * 3600, frames: 1160 }, { filter: 'LP', exposureSec: 42 * 3600, frames: 1260 }, { filter: 'SII', exposureSec: 27 * 3600, frames: 628 }],
      objects, bestNights: [], weather: { known: 356, nights: 356, clearImaged: 27, clearMissed: 84, mixedImaged: 9, mixedMissed: 71, cloudyImaged: 2, cloudy: 163, imagedUnknown: 0 },
      images: seen.slice(0, 4).map((o, i) => ({ id: `i${i}`, objectId: o.id, objectName: o.name, title: o.name, addedAt: `2026-1${i % 3}-15T12:00:00Z`, url: o.url, previewUrl: o.url, path: '' })),
      previous: null, moments: [{ kind: 'longestNight', night: '2026-10-11', objectId: seen[0].id, objectName: seen[0].name, exposureSec: 7.5 * 3600 }], highlights: [],
    });
    await go(page, '/season');
  }
  const heading = (page: Page, name: RegExp) => page.getByRole('heading', { name }).first();
  shot('season/season-page', async p => { await openSeason(p); await save('season/season-page.webp', await tall(p, 831)); });
  shot('season/season-weather', async p => { await openSeason(p); await save('season/season-weather.webp', await area(p, [cardOf(heading(p, /By telescope/i)), cardOf(heading(p, /By filter/i)), cardOf(heading(p, /weather/i))])); });
  shot('season/season-objects', async p => { await openSeason(p); await save('season/season-objects.webp', await area(p, [heading(p, /objects/i).locator('xpath=..')])); });

  /* ── A book: four of its pages side by side, and its editor ───────────── */
  shot('reports/book-editor', async p => {
    await mock(p, '**/api/books/b1', { ...SAMPLE_BOOK, tone: 'dark', design: newDesign('photo') });
    await go(p, '/library/books/b1');
    await wait(3000);
    await p.getByRole('heading', { name: 'Choose its look' }).evaluate(el => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 150));
    await redact(p);
    await save('reports/book-editor.webp', await view(p));
  });
  shot('reports/book', async p => {
    await mock(p, '**/api/books/b1', SAMPLE_BOOK);
    await p.setViewportSize({ width: 1400, height: 1400 });
    await go(p, '/print/book/b1');
    await wait(3000);
    await redact(p);
    // The facing view shows two pages at a time: step through it and keep the cover, the contents, a chapter and the index.
    await p.getByRole('button', { name: 'Facing pages' }).click();
    const found = new Map<string, Buffer>();
    for (let step = 0; step < 20 && !found.has('index'); step++) {
      await wait(500);
      for (const face of await p.locator('[data-face][data-page]').all()) {
        const key = await face.getAttribute('data-face');
        if (key && !found.has(key)) found.set(key, await face.screenshot({ type: 'png' }));
      }
      await p.keyboard.press('ArrowRight');
    }
    const picked = ['cover', 'contents', 'M42', 'index'].map(k => found.get(k));
    if (picked.some(x => !x)) throw new Error(`the book has only ${[...found.keys()].join(', ')}`);
    const cells = await Promise.all(picked.map(async x => sharp(x).resize({ width: 340, height: 481, fit: 'cover', position: 'top' }).png().toBuffer()));
    await save('reports/book.webp', await sharp({ create: { width: 1400, height: 497, channels: 3, background: '#cbd5e1' } }).composite(cells.map((input, i) => ({ input, left: 8 + i * 348, top: 8 }))).png().toBuffer());
  });

}
