import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, json, ok } from './fixtures/mocks';

/**
 * Side by side on the Control page: the two panes' cards keep their columns when one has a live session's
 * charts, and the Side by side button offers the full controls or the pictures alone.
 */

const profile = (id: string, name: string) => ({
  id, name, model: 'SeeStar S50 Pro', hostname: '192.168.1.20', shareName: 'EMMC Images',
  username: 'guest', password: '', createdAt: '2024-01-01T00:00:00Z', kind: 'seestar-s50-pro', color: '#14b8a6', autoImportEnabled: false,
  autoImportInterval: 60, archivedAt: null, connectionType: 'smb', localPath: '', deviceId: null, transports: [],
  activeTransportId: null, importJpg: true, importFits: true, importThumbnails: true, importSubFrames: false, importVideos: false,
  archiveAllFiles: false, syncCalibrationFrames: true, trackDeviceIdentity: true, pinnedTransportId: null,
  activeOpticalConfigId: null, opticalConfigs: [],
});

const status = {
  checkedAt: new Date().toISOString(), reachable: true, error: null, name: 'Seestar',
  mount: { connected: true, tracking: true, slewing: false, atPark: false, atHome: false, ra: 5.5, dec: -5.4 },
  camera: { connected: true, state: 0, temperatureC: 27, gain: 200, fanSpeed: 0, dewHeaterOn: null },
  focuser: { connected: true, position: 994, isMoving: false },
  filterWheel: { connected: true, position: 1, names: ['Dark', 'IR', 'LP'] },
  limits: { camera: null, focuserMax: 2600, axisMaxRate: null, dewHeaterSupported: false },
};

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function setupPair(page: Page) {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  const now = Date.now();
  await page.route('**/api/telescopes', r => r.fulfill(json(ok([profile('scope-1', 'Backyard S50'), profile('scope-2', 'Roof S30')]))));
  await page.route('**/api/telescopes/*/control/status', r => r.fulfill(json(ok(status))));
  await page.route('**/api/telescopes/*/control/target', r => r.fulfill(json(ok({
    imaging: true, source: 'share', objectId: 'M42', targetName: 'M42', session: null, offsetArcmin: null,
  }))));
  await page.route('**/api/telescopes/*/control/native/imaging', r => r.fulfill(json(ok({
    running: true, phase: 'stacking', message: null, target: 'M42', exposureS: 30, planet: null, startedAt: new Date(now).toISOString(), endedAt: null, watch: null,
  }))));
  for (const path of ['control/center', 'control/autofocus', 'control/conditions'])
    await page.route(`**/api/telescopes/*/${path}`, r => r.fulfill(json(ok(null))));
  await page.route('**/api/telescopes/*/live-stack/status**', r => r.fulfill(json(ok({
    running: true, paused: false, hasImage: true, imageAt: new Date(now).toISOString(), startedAt: new Date(now).toISOString(), width: 1080, height: 1920, version: 3, error: null,
  }))));
  await page.route('**/api/telescopes/*/live-stack/watch**', r => r.fulfill(json(ok({
    running: true, paused: false, hasImage: true, imageAt: new Date(now).toISOString(), startedAt: new Date(now).toISOString(), width: 1080, height: 1920, version: 3, error: null,
  }))));
  await page.route('**/api/telescopes/*/live-stack/preview.jpg**', r => r.fulfill({ status: 200, contentType: 'image/png', body: pixel }));
  // One pane has a full session's charts: before the columns were fixed its chart stretched the picture column
  // and squeezed every card beside it.
  const frames = Array.from({ length: 30 }, (_, i) => ({
    name: `f${i}`, at: new Date(now - (30 - i) * 10_000).toISOString(), starCount: 1300 + i * 8,
    fwhm: 1.8 + i * 0.01, elongation: 1.1, grade: 'good', flags: [],
  }));
  await page.route('**/api/telescopes/scope-1/control/health', r => r.fulfill(json(ok({
    target: 'M42', frames, pending: 0, assessment: { status: 'good', baseline: { fwhm: 1.8, stars: 1400 }, reasons: [] }, error: null,
  }))));
  await page.route('**/api/telescopes/scope-2/control/health', r => r.fulfill(json(ok({
    target: null, frames: [], pending: 0, assessment: { status: 'unknown', reasons: [], baseline: null, recent: null }, error: null,
  }))));
  await page.route('**/api/telescopes/*/scope/telemetry', r => r.fulfill(json(ok({
    readAt: new Date(now).toISOString(), device: { name: 'x', model: 'S50 Pro', firmware: '9.75', system: null, focalLengthMm: 250, fNumber: 5, capabilities: [] },
    power: { batteryPercent: 89, charging: false, chargerStatus: 'Discharging', batteryTempC: 13, cpuTempC: 35, overTemp: false }, network: { signalDbm: -59, band: 5 },
    storage: { current: 'emmc', volumes: [{ name: 'emmc', freeMb: 41677, totalMb: 106291, usedPercent: 61 }] }, mount: { armClosed: false, eqMode: true, tracking: true },
    tilt: { x: 0, y: -1, z: 0, angleDeg: 90 }, activity: { working: ['View'], stack: { state: 'stacking', stackedFrames: 16, droppedFrames: 0, exposureSec: 30, elapsedSec: 480, target: 'M42' } },
    solve: null, polar: { totalDeg: 0.85 }, filterWheel: { position: 1, names: ['dark', 'IRCUT', 'LP'], exposureSec: [2, 2, 2] }, clock: { driftSeconds: 1 },
    settings: [{ key: 'heater_enable', value: true }], location: { latitude: null, longitude: null }, pointing: { raHours: 5.5, decDeg: -5.4 },
    cameras: { main: {}, wide: {} }, focusers: { main: {} }, events: [],
  }))));
  await page.route('**/api/seestar/connection-key', r => r.fulfill(json(ok({ present: true, fingerprint: 'x', savedAt: null }))));
  await page.route('**/api/preferences/control-intro', r => r.fulfill(json(ok({ seen: true }))));
}

test.describe('Control side by side', () => {
  for (const width of [1280, 1920]) {
    test(`keeps the cards in their own column beside the live charts at ${width}`, async ({ page }) => {
      // Tall enough for the session charts to show; on a shorter window they drop out by design.
      await page.setViewportSize({ width, height: width >= 1920 ? 1200 : 900 });
      await setupPair(page);
      await page.goto('/control/scope-1?with=scope-2');
      await expect(page.getByText('Session health').first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Stop all', exact: true })).toHaveCount(2);
      const layout = await page.evaluate(() => {
        const missions = [...document.querySelectorAll('section[aria-label="Imaging mission"]')].map(el => {
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, width: r.width };
        });
        const health = [...document.querySelectorAll('section')].filter(el => el.textContent?.startsWith('Session health')).map(el => {
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, width: r.width };
        });
        return {
          missions,
          health,
          pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          clipped: [...document.querySelectorAll('section[aria-label="Imaging mission"] *')].filter(el => {
            const r = el.getBoundingClientRect();
            const parent = el.closest('section[aria-label="Imaging mission"]')!.getBoundingClientRect();
            return r.width > 1 && (r.left < parent.left - 1 || r.right > parent.right + 1);
          }).length,
        };
      });
      expect(layout.missions).toHaveLength(2);
      for (const mission of layout.missions) expect(mission.width).toBeGreaterThan(300);
      const divider = page.getByRole('separator');
      await expect(divider).toBeVisible();
      const dividerBox = await divider.boundingBox();
      expect(dividerBox).toBeTruthy();
      // It sits in the gap between the two panes, from the top of the panes to the bottom.
      expect(dividerBox!.x).toBeGreaterThan(layout.missions[0].right);
      expect(dividerBox!.x).toBeLessThan(layout.missions[1].left);
      expect(dividerBox!.height).toBeGreaterThan(200);
      // The charts (shown where the window is tall enough) keep to the picture column: they never squeeze one pane's
      // cards smaller than the other's.
      expect(Math.abs(layout.missions[0].width - layout.missions[1].width)).toBeLessThanOrEqual(24);
      for (const panel of layout.health.filter(h => h.width > 1)) expect(panel.width).toBeLessThan(400);
      expect(layout.pageOverflow).toBeLessThanOrEqual(1);
      expect(layout.clipped).toBe(0);
    });
  }

  test('the Side by side button opens a menu with Full controls and Image only', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await setupPair(page);
    await page.goto('/control/scope-1');
    await page.getByRole('button', { name: 'Side by side', exact: true }).click();
    const menu = page.getByRole('menu', { name: 'Side by side' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Full controls' })).toHaveAttribute('href', '/control/scope-1?with=scope-2');
    await expect(menu.getByRole('menuitem', { name: 'Image only' })).toHaveAttribute('href', '/control/scope-1?with=scope-2&view=images');
  });

  test('Image only shows just the two pictures and their tools, and Exit returns to the controls', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await setupPair(page);
    await page.goto('/control/scope-1');
    await page.getByRole('button', { name: 'Side by side', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Image only' }).click();

    await expect(page).toHaveURL(/\/control\/scope-1\?with=scope-2&view=images$/);
    const viewer = page.getByRole('dialog', { name: 'Image only' });
    await expect(viewer).toBeVisible();
    await expect(viewer.getByRole('img', { name: "The stack the telescope is building" })).toHaveCount(2);
    await expect(viewer.getByRole('toolbar', { name: 'Manual controls' })).toHaveCount(2);
    await expect(viewer.getByRole('button', { name: 'Move' })).toHaveCount(2);
    await expect(viewer.getByRole('button', { name: 'Enlarge picture' })).toHaveCount(2);
    await expect(viewer.getByRole('separator')).toBeVisible();
    // No control-center chrome: no bars, tabs or cards.
    await expect(page.getByRole('button', { name: 'Stop all', exact: true })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Operate' })).toHaveCount(0);
    await expect(page.getByText('Session health')).toHaveCount(0);
    // The viewer covers the page's nav: nothing behind it can be seen or clicked.
    const cover = await viewer.evaluate(el => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(72, 27);
      return {
        rect: [r.left, r.top, r.right, r.bottom],
        viewport: [document.documentElement.clientWidth, document.documentElement.clientHeight],
        top: top?.tagName ?? null,
        topInside: !!top && el.contains(top),
      };
    });
    expect(cover.topInside, JSON.stringify(cover)).toBe(true);
    expect(cover.rect[0]).toBe(0);
    expect(cover.rect[1]).toBe(0);
    // The page's scrollbar may take a few pixels on the right; the viewer covers the rest of the window.
    expect(cover.rect[2]).toBeGreaterThanOrEqual(cover.viewport[0] - 20);
    expect(cover.rect[3]).toBe(cover.viewport[1]);

    // The tools and the enlarged picture still open above the viewer.
    await viewer.getByRole('button', { name: 'Move' }).first().click();
    await expect(viewer.getByRole('dialog', { name: 'Move' })).toBeVisible();
    await viewer.getByRole('button', { name: 'Move' }).first().click();
    await viewer.getByRole('button', { name: 'Enlarge picture' }).first().click();
    const enlarged = page.getByRole('dialog', { name: 'Live picture, enlarged' });
    await expect(enlarged).toBeVisible();
    await enlarged.getByRole('button', { name: 'Close enlarged picture' }).click();
    await expect(enlarged).toHaveCount(0);

    await viewer.getByRole('link', { name: 'Exit image only' }).click();
    await expect(page).toHaveURL(/\/control\/scope-1\?with=scope-2$/);
    await expect(page.getByRole('dialog', { name: 'Image only' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Stop all', exact: true })).toHaveCount(2);
  });

  test('Escape leaves Image only', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await setupPair(page);
    await page.goto('/control/scope-1?with=scope-2&view=images');
    await expect(page.getByRole('dialog', { name: 'Image only' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/control\/scope-1\?with=scope-2$/);
  });
});
