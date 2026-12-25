import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, json, ok } from './fixtures/mocks';

/**
 * The header of the control center with several long-named telescopes. Every button in it has to stay on screen at every
 * width, Stop all above all, and nothing in it may print over anything else.
 */

const NAMES = [
  'Backyard Observatory Seestar S50',
  'Cabin Rooftop Seestar S30 Pro',
  'Traveling Kit Seestar S50 Number Two',
  'Astronomy Club Dome Seestar S30',
];

const profile = (i: number, kind = 'seestar-s50-pro') => ({
  id: `scope-${i + 1}`, name: NAMES[i], model: 'SeeStar S50 Pro', hostname: `192.168.1.${20 + i}`, shareName: 'EMMC Images',
  username: 'guest', password: '', createdAt: '2024-01-01T00:00:00Z', kind, color: '#14b8a6', autoImportEnabled: false,
  autoImportInterval: 60, archivedAt: null, connectionType: 'smb', localPath: '', deviceId: null, transports: [],
  activeTransportId: null, importJpg: true, importFits: true, importThumbnails: true, importSubFrames: false, importVideos: false,
  archiveAllFiles: false, syncCalibrationFrames: true, trackDeviceIdentity: true, pinnedTransportId: null,
  activeOpticalConfigId: null, opticalConfigs: [],
});

const status = (mountConnected: boolean) => ({
  checkedAt: new Date().toISOString(), reachable: true, error: null, name: 'Seestar',
  mount: { connected: mountConnected, tracking: false, slewing: false, atPark: false, atHome: false, ra: 5.5, dec: -5.4 },
  camera: { connected: true, state: 0, temperatureC: 27, gain: 200, fanSpeed: 0, dewHeaterOn: null },
  focuser: { connected: true, position: 994, isMoving: false },
  filterWheel: { connected: true, position: 1, names: ['Dark', 'IR', 'LP'] },
  limits: { camera: null, focuserMax: 2600, axisMaxRate: null, dewHeaterSupported: false },
});

/** An ASIAIR in the middle of a plan with a long target name, the widest its header gets. */
function asiairLive() {
  const none = { connected: true, error: null, lastAlert: null };
  return {
    host: '192.168.1.40', now: Date.now(), pierSide: null, logReadAt: null, heard: {},
    imager: { ...none, temperatureC: -10, coolerPowerPct: 40, signalDbm: -55, firmware: null, piTempC: 45, piWarning: null, rotatorDeg: null, updatedAt: Date.now() },
    guider: { ...none, appState: 'Guiding', appStateAt: null, settling: false, pixelScale: 2, recent: { rmsRa: 0.5, rmsDec: 0.4, rmsTotal: 0.6, steps: 0, starLost: 0 }, steps: [], lastStarLostAt: null, lastSettle: null, lastDitherAt: null },
    plan: { night: null, target: 'NGC 7000 North America Nebula', running: true, batch: null, lastFrameAt: new Date().toISOString(), lastLineAt: null, lights: 0, integrationSec: 0, lastAutofocus: null, flips: 0, lastFlipAt: null, problems: 0, mount: { raHours: null, decDeg: null, solved: false, at: null, tracking: null, home: false }, filter: null, rotatorDeg: null, recent: [] },
    rig: { progress: null, sequence: null, exposure: null, lastFile: null, solve: null, goto: null, lastFlipAt: null, autofocus: null, focuserPosition: null, filterSlot: null, rotatorTargetDeg: null, mount: null },
  };
}

async function setup(page: Page, { mountConnected = true, kinds = [] as string[] } = {}) {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  await page.route('**/api/telescopes', r => r.fulfill(json(ok(NAMES.map((_, i) => profile(i, kinds[i]))))));
  await page.route('**/api/telescopes/*/control/status', r => r.fulfill(json(ok(status(mountConnected)))));
  await page.route('**/api/telescopes/*/control/target', r => r.fulfill(json(ok({
    imaging: mountConnected, source: 'share', objectId: null, targetName: 'NGC 925', session: null, offsetArcmin: null,
  }))));
  for (const path of ['control/center', 'control/autofocus', 'control/conditions', 'control/native/imaging'])
    await page.route(`**/api/telescopes/*/${path}`, r => r.fulfill(json(ok(null))));
  await page.route('**/api/telescopes/*/live-stack/*', r => r.fulfill(json(ok({ running: false, paused: false, hasImage: false, imageAt: null, startedAt: null, width: null, height: null, version: 0, error: null }))));
  await page.route('**/api/telescopes/*/control/health', r => r.fulfill(json(ok({ target: null, frames: [], pending: 0, assessment: { status: 'unknown', reasons: [], baseline: null, recent: null }, error: null }))));
  await page.route('**/api/telescopes/*/scope/telemetry', r => r.fulfill(json({ ok: false, error: { code: 'NO_CONNECTION_KEY', message: 'This telescope needs the Seestar connection key.' } }, 409)));
  await page.route('**/api/seestar/connection-key', r => r.fulfill(json(ok({ present: true, fingerprint: 'x', savedAt: null }))));
  await page.route('**/api/preferences/control-intro', r => r.fulfill(json(ok({ seen: true }))));
  await page.route('**/api/telescopes/*/asiair/live', r => r.fulfill(json(ok(asiairLive()))));
  await page.route('**/api/telescopes/*/asiair/conditions', r => r.fulfill(json(ok(null))));
}

/** What is wrong with the headers as drawn: controls outside the window or covered, and boxes printed over each other. */
function headerFaults(page: Page) {
  return page.evaluate(() => {
    const faults: string[] = [];
    const width = document.documentElement.clientWidth;
    const label = (el: Element) => (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 40);
    const bars = [...document.querySelectorAll('section.hero-flat')];
    bars.forEach((bar, pane) => {
      const box = bar.getBoundingClientRect();
      const shown = [...bar.querySelectorAll('a, button, [data-link], [role="tab"], span[title]')]
        .map(el => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 1 && r.height > 1);
      for (const { el, r } of shown) {
        if (r.left < -0.5 || r.right > width + 0.5) faults.push(`pane ${pane}: "${label(el)}" is off screen (${Math.round(r.left)}-${Math.round(r.right)} of ${width})`);
        else if (r.left < box.left - 0.5 || r.right > box.right + 0.5) faults.push(`pane ${pane}: "${label(el)}" leaves its header`);
        // A disabled button lets the pointer through to its wrapper, so "inside it or around it" both count as not covered.
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (r.top < window.innerHeight && hit && !el.contains(hit) && !hit.contains(el)) faults.push(`pane ${pane}: "${label(el)}" is covered by "${label(hit)}"`);
      }
      for (let i = 0; i < shown.length; i++) {
        for (let j = i + 1; j < shown.length; j++) {
          const a = shown[i], b = shown[j];
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
          const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
          // The selected tab's underline overlaps its neighbor's border by a pixel.
          if (x > 1.5 && y > 1.5) faults.push(`pane ${pane}: "${label(a.el)}" overlaps "${label(b.el)}"`);
        }
      }
    });
    return faults;
  });
}

const WIDTHS = [390, 768, 1024, 1280, 1440, 1920];
const VIEWS = [
  { title: 'connected', path: '/control/scope-4', opts: {}, stops: 1 },
  { title: 'disconnected', path: '/control/scope-4', opts: { mountConnected: false }, stops: 1 },
  { title: 'side by side', path: '/control/scope-1?with=scope-2', opts: {}, stops: 2 },
  { title: 'side by side, disconnected', path: '/control/scope-1?with=scope-2', opts: { mountConnected: false }, stops: 2 },
  { title: 'ASIAIR', path: '/control/scope-4', opts: { kinds: ['seestar-s50-pro', 'seestar-s50-pro', 'seestar-s50-pro', 'asiair'] }, stops: 0 },
  { title: 'DWARF', path: '/control/scope-4', opts: { kinds: ['seestar-s50-pro', 'seestar-s50-pro', 'seestar-s50-pro', 'dwarf-3'] }, stops: 0 },
];

test.describe('Control header with four long-named telescopes', () => {
  for (const view of VIEWS) {
    for (const width of WIDTHS) {
      test(`${view.title} at ${width} keeps every control on screen`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await setup(page, view.opts);
        await page.goto(view.path);
        const bar = page.locator('section.hero-flat');
        await expect(bar.getByRole('link', { name: new RegExp(NAMES[1]) }).first()).toBeVisible();
        const stops = page.getByRole('button', { name: 'Stop all', exact: true });
        await expect(stops).toHaveCount(view.stops);
        await page.evaluate(() => document.fonts.ready);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}-${view.title.replace(/\W+/g, '-')}-${width}.png` });
        expect(await headerFaults(page)).toEqual([]);
        // The stacked panes of a narrow window have their second header further down.
        for (let i = 0; i < view.stops; i++) {
          await stops.nth(i).scrollIntoViewIfNeeded();
          await expect(stops.nth(i)).toBeInViewport({ ratio: 1 });
          expect(await headerFaults(page)).toEqual([]);
        }
      });
    }
  }

  // The longest tab names of any language, on a phone.
  test('Dutch tabs all stay on screen on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setup(page);
    await page.addInitScript(() => localStorage.setItem('nebulis-language', 'nl'));
    await page.goto('/control/scope-4');
    await expect(page.getByRole('tab', { name: 'Geschiedenis' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await headerFaults(page)).toEqual([]);
  });
});
