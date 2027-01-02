import { test, expect, type Page } from '@playwright/test';
import type { ScopeTelemetry } from '../../src/lib/api/seestarScope';
import { mockAllRoutes, mockAdminAuth, mockViewerAuth, json, ok } from './fixtures/mocks';

/**
 * Parts of the Control page the main spec does not pin: the live stream, Record now, a viewer who is not an admin, and Free up space.
 * Each starts from the smallest telescope the page needs, so a failure names the feature and not the fixture.
 */

const scope = {
  id: 'seestar-1', name: 'Garden Seestar', model: 'SeeStar S50 Pro', hostname: '192.168.1.221', shareName: 'EMMC Images', username: 'guest', password: '',
  createdAt: '2024-01-01T00:00:00Z', kind: 'seestar-s50-pro', color: '#14b8a6', autoImportEnabled: true, autoImportInterval: 60, archivedAt: null,
  connectionType: 'smb', localPath: '', deviceId: null, transports: [], activeTransportId: null, importJpg: true, importFits: true, importThumbnails: true,
  importSubFrames: false, importVideos: false, archiveAllFiles: false, syncCalibrationFrames: true, trackDeviceIdentity: true, pinnedTransportId: null,
  activeOpticalConfigId: null, opticalConfigs: [],
};

const status = {
  checkedAt: new Date().toISOString(), reachable: true, error: null, name: 'Seestar S50 Pro_0a1b2c3d',
  mount: { connected: true, tracking: true, slewing: false, atPark: false, atHome: false, ra: 5.587917, dec: -5.389722 },
  camera: { connected: true, state: 0, temperatureC: 27.3, gain: 200, fanSpeed: 0, dewHeaterOn: null },
  focuser: { connected: true, position: 994, isMoving: false },
  filterWheel: { connected: true, position: 1, names: ['Dark', 'IR', 'LP'] },
  limits: { camera: { width: 2160, height: 3840, gainMin: 0, gainMax: 600, exposureMinS: 0.00003, exposureMaxS: 2000 }, focuserMax: 2600, axisMaxRate: { primary: 3, secondary: 3 }, dewHeaterSupported: false },
};

const liveStopped = { running: false, paused: false, hasImage: false, imageAt: null, startedAt: null, width: null, height: null, version: 0, error: null };
const idle = { running: false, phase: 'idle', message: null, target: null, exposureS: null, startedAt: null, endedAt: null, watch: null };

/** A whole telemetry snapshot, typed against the page's own model so a field the page reads cannot be left out of the fixture. */
function telemetry(freeMb: number): ScopeTelemetry {
  return {
    readAt: new Date().toISOString(),
    device: { name: 'x', model: 'S50 Pro', firmware: '9.75', system: null, focalLengthMm: 250, fNumber: 5, capabilities: [] },
    power: { batteryPercent: 90, chargerStatus: 'Discharging', charging: false, cpuTempC: 37, batteryTempC: 13, batteryTempState: null, overTemp: false },
    network: { signalDbm: -59, frequencyMhz: 5180, band: '5' },
    storage: { volumes: [{ name: 'emmc', state: null, totalMb: 106291, freeMb, usedPercent: 92 }], current: 'emmc', usbConnected: false },
    mount: { armClosed: false, eqMode: true, tracking: true, moveType: null },
    pointing: { raHours: 6.15, decDeg: 24.39, altDeg: 40, azDeg: 120 },
    tilt: { x: 0, y: -1, z: 0, angleDeg: 90 },
    cameras: { main: null, wide: null },
    focusers: { main: null, wide: null },
    filterWheel: { names: ['dark', 'IRCUT', 'LP'], position: 1, exposureSec: [2, 2, 2] },
    solve: null,
    polar: { at: null, state: null, totalDeg: 0.5, azimuthDeg: null, altitudeDeg: null, durationMs: null },
    activity: { working: [], viewMode: null, viewState: null },
    clock: { iso: null, timeZone: null, driftSeconds: 1 },
    location: { latitude: null, longitude: null },
    settings: [],
    events: [],
  };
}

async function setup(page: Page, auth: (p: Page) => Promise<void> = mockAdminAuth) {
  await mockAllRoutes(page);
  await auth(page);
  await page.route('**/api/telescopes', r => r.fulfill(json(ok([scope]))));
  await page.route('**/api/telescopes/seestar-1/control/status', r => r.fulfill(json(ok(status))));
  await page.route('**/api/telescopes/seestar-1/live-stack/status', r => r.fulfill(json(ok(liveStopped))));
  await page.route('**/api/telescopes/seestar-1/live-stack/watch', r => r.fulfill(json(ok({ ...liveStopped, running: true }))));
  await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok(idle))));
  await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({ imaging: false, source: null, objectId: null, targetName: null, session: null, offsetArcmin: null }))));
  await page.route('**/api/telescopes/seestar-1/control/conditions', r => r.fulfill(json(ok(null))));
  await page.route('**/api/seestar/connection-key', r => r.fulfill(json(ok({ present: true, fingerprint: 'x', savedAt: null }))));
  await page.route('**/api/telescopes/seestar-1/scope/telemetry', r => r.fulfill(json({ ok: false, error: { code: 'NO_CONNECTION_KEY', message: 'This telescope needs the Seestar connection key.' } }, 409)));
}

test.describe('Control page, parts the main spec leaves out', () => {
  test('opens the live stream, and keeps reading by polling when the stream is refused', async ({ page }) => {
    await setup(page);
    let polled = 0;
    await page.route('**/api/telescopes/seestar-1/control/status', r => { polled += 1; return r.fulfill(json(ok(status))); });
    await page.route('**/api/telescopes/seestar-1/control/stream', r => r.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' }));
    const asked = page.waitForRequest(/\/api\/telescopes\/seestar-1\/control\/stream/);
    await page.goto('/control/seestar-1');
    await asked;
    // The page still shows the telescope, from its own requests.
    await expect(page.getByRole('button', { name: /Stop all|Stop/ }).first()).toBeVisible();
    await expect.poll(() => polled).toBeGreaterThan(0);
  });

  test('a stream event is written into the page without a request for it', async ({ page }) => {
    await setup(page);
    // The polled route says idle; the stream says a run is going. The stream's word shows first and the page keeps it while the stream is up.
    const running = { ...idle, running: true, phase: 'stacking', target: 'M35', exposureS: 10, startedAt: new Date().toISOString() };
    await page.route('**/api/telescopes/seestar-1/control/stream', r => r.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
      body: `retry: 600000\n\nevent: native\ndata: ${JSON.stringify(running)}\n\n`,
    }));
    await page.goto('/control/seestar-1');
    await expect(page.getByText('M35').first()).toBeVisible();
  });

  test('History has Record now, which asks the server to log by hand and then offers Stop recording', async ({ page }) => {
    await setup(page);
    const overview = (recording: boolean) => ({ recording: { recording, manual: recording, sessionId: recording ? 'a' : null, reason: recording ? 'manual' : null }, sessions: [], keepDays: 365, syncsSubFrames: false });
    const posts: unknown[] = [];
    await page.route('**/api/telescopes/seestar-1/scope/log', r => r.fulfill(json(ok(overview(false)))));
    await page.route('**/api/telescopes/seestar-1/scope/log/recording', r => { posts.push(r.request().postDataJSON()); return r.fulfill(json(ok(overview(true)))); });
    await page.goto('/control/seestar-1?tab=history');
    await page.getByRole('button', { name: 'Record now' }).click();
    await expect.poll(() => posts).toEqual([{ on: true }]);
    await expect(page.getByRole('button', { name: 'Stop recording' })).toBeVisible();
  });

  test('a viewer who is not an admin can read the page but is told it is view only', async ({ page }) => {
    await setup(page, mockViewerAuth);
    await page.goto('/control/seestar-1');
    await expect(page.getByText('Garden Seestar').first()).toBeVisible();
    // Standing facts wait behind the bell, not in the bar.
    await page.getByRole('button', { name: /Show messages/ }).click();
    await expect(page.getByText('View only. Sign in as an admin to control the telescope.')).toBeVisible();
  });

  test('the storage gauge opens Free up space, which lists folders and asks twice before deleting', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setup(page);
    await page.route('**/api/telescopes/seestar-1/scope/telemetry', r => r.fulfill(json(ok(telemetry(8000)))));
    await page.route('**/api/telescopes/seestar-1/scope/subs', r => r.fulfill(json(ok({
      folders: [{ name: 'M31_sub', files: 120, frames: 40, bytes: 4_000_000_000, hasFolders: false, copied: 120, notCopied: 0, framesNotCopied: 0, notCopiedBytes: 0 }], totalBytes: 4_000_000_000, syncsSubFrames: true,
    }))));
    const deletes: unknown[] = [];
    await page.route('**/api/telescopes/seestar-1/scope/subs/delete', r => { deletes.push(r.request().postDataJSON()); return r.fulfill(json(ok({ results: [{ name: 'M31_sub', files: 120, bytesFreed: 4_000_000_000, error: null }], bytesFreed: 4_000_000_000, filesDeleted: 120 }))); });
    await page.goto('/control/seestar-1');
    await page.getByRole('button', { name: /Free up space/ }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('M31_sub');
    await dialog.getByRole('checkbox').first().check();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    // The second question names the exact size, and nothing is deleted before it is answered.
    await expect(page.getByRole('heading', { name: 'Delete from the Seestar?' }).last()).toBeVisible();
    await expect(page.getByText(/permanently deletes M31_sub/)).toContainText('sub-frames: 40');
    expect(deletes).toHaveLength(0);
  });
});
