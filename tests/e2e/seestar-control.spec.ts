import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, json, ok } from './fixtures/mocks';

/**
 * The Seestar control center (/control/:id). The server talks to the telescope
 * over its own JSON-RPC channel; these specs pin what the page does with the status it is sent,
 * which commands it posts, and how several telescopes are switched between.
 */

const scope = {
  id: 'seestar-1',
  name: 'Garden Seestar',
  model: 'SeeStar S50 Pro',
  hostname: '192.168.1.221',
  shareName: 'EMMC Images',
  username: 'guest',
  password: '',
  createdAt: '2024-01-01T00:00:00Z',
  kind: 'seestar-s50-pro',
  color: '#14b8a6',
  autoImportEnabled: true,
  autoImportInterval: 60,
  archivedAt: null,
  connectionType: 'smb',
  localPath: '',
  deviceId: null,
  transports: [],
  activeTransportId: null,
  importJpg: true,
  importFits: true,
  importThumbnails: true,
  importSubFrames: false,
  importVideos: false,
  archiveAllFiles: false,
  syncCalibrationFrames: true,
  trackDeviceIdentity: true,
  pinnedTransportId: null,
  activeOpticalConfigId: null,
  opticalConfigs: [],
};

const connected = {
  checkedAt: new Date().toISOString(),
  reachable: true,
  error: null,
  name: 'Seestar S50 Pro_0a1b2c3d',
  mount: { connected: true, tracking: true, slewing: false, atPark: false, atHome: false, ra: 5.587917, dec: -5.389722 },
  camera: { connected: true, state: 0, temperatureC: 27.3, gain: 200, fanSpeed: 0, dewHeaterOn: null },
  focuser: { connected: true, position: 994, isMoving: false },
  filterWheel: { connected: true, position: 1, names: ['Dark', 'IR', 'LP'] },
  limits: {
    camera: { width: 2160, height: 3840, gainMin: 0, gainMax: 600, exposureMinS: 0.00003, exposureMaxS: 2000 },
    focuserMax: 2600,
    axisMaxRate: { primary: 3, secondary: 3 },
    dewHeaterSupported: false,
  },
};

async function setup(page: Page, status: unknown, profile: unknown = scope) {
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  await page.route('**/api/telescopes', r => r.fulfill(json(ok([profile]))));
  await page.route('**/api/telescopes/seestar-1/control/status', r => r.fulfill(json(ok(status))));
  await page.route('**/api/telescopes/seestar-1/live-stack/status', r => r.fulfill(json(ok(liveStopped))));
  await page.route('**/api/telescopes/seestar-1/live-stack/watch', r => r.fulfill(json(ok({ ...liveStopped, running: true }))));
  await page.route('**/api/telescopes/seestar-1/control/center', r => r.fulfill(json(ok(null))));
  await page.route('**/api/telescopes/seestar-1/control/autofocus', r => r.fulfill(json(ok(null))));
  await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok(nothingImaging))));
  await page.route('**/api/telescopes/seestar-1/control/health', r => r.fulfill(json(ok(noHealth))));
  await page.route('**/api/telescopes/seestar-1/control/conditions', r => r.fulfill(json(ok(null))));
  await mockControlChannel(page, 'seestar-1');
  // The key is what the page expects; a test that wants it missing overrides this later.
  await page.route('**/api/seestar/connection-key', r => r.fulfill(json(ok({ present: true, fingerprint: 'x', savedAt: null }))));
}

/** A run at its fullest: the telescope stacking, with telemetry, the sky, the session's charts and catalog facts all there, so the page is as tall as it gets. */
async function setupFullRun(page: Page) {
  await setup(page, { ...connected, filterWheel: { connected: true, position: 1, names: ['dark', 'IRCUT', 'LP'] }, camera: { ...connected.camera, dewHeaterOn: true }, limits: { ...connected.limits, dewHeaterSupported: true } });
  const now = Date.now();
  await page.route('**/api/seestar/connection-key', r => r.fulfill(json(ok({ present: true, fingerprint: 'x', savedAt: null }))));
  // A clear forecast: the shared one's cloud rises and falls with the hour of the day, which would make Start ask about cloud first on some runs.
  const clearHours = Array.from({ length: 12 }, (_, i) => ({ time: new Date(now + (i - 1) * 3600_000).toISOString(), cloudCover: 10 }));
  await page.route('**/api/forecast?**', r => r.fulfill(json(ok({ location: { lat: 41.6, lon: -93.6 }, timezone: 'America/Chicago', hourly: clearHours, tonight: {}, nightRatings: [], sources: { weather: null, seeing: null } }))));
  await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok({ running: true, phase: 'stacking', message: null, target: 'M35', exposureS: 10, startedAt: new Date(now).toISOString(), endedAt: null, watch: null }))));
  await page.route('**/api/telescopes/seestar-1/live-stack/status', r => r.fulfill(json(ok({ ...liveStopped, running: true, hasImage: true, version: 3, imageAt: new Date(now).toISOString() }))));
  await page.route('**/api/telescopes/seestar-1/live-stack/preview.jpg**', r => r.fulfill({ status: 200, contentType: 'image/png', body: pixel }));
  await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({ imaging: true, source: 'share', objectId: 'NGC925', targetName: 'NGC 925', session: { frames: 80, integrationS: 2400, exposureS: 10, filter: 'IRCUT', lastFrameAt: new Date(now).toISOString(), secondsSinceLastFrame: 5 }, offsetArcmin: 1.2 }))));
  await page.route('**/api/catalog/NGC925/info', r => r.fulfill(json(ok(ngc925Info))));
  await page.route('**/api/catalog/NGC925/image', r => r.fulfill({ status: 200, contentType: 'image/png', body: pixel }));
  await page.route('**/api/telescopes/seestar-1/control/conditions', r => r.fulfill(json(ok({ cloudCover: 17, humidity: 89, dewMarginC: 1.8, dewRisk: 'possible', windKmh: 5, seeing: 3, units: { temperature: 'fahrenheit', wind: 'mph' }, moon: { illumination: 14, altitudeDeg: 18, up: true, separationDeg: 86, verdict: 'ok' } }))));
  const frames = Array.from({ length: 30 }, (_, i) => ({ name: `f${i}`, at: new Date(now - (30 - i) * 10_000).toISOString(), starCount: 1300 + i * 8, fwhm: 2.4 + i * 0.01, elongation: 1.1, grade: 'good', flags: [] }));
  await page.route('**/api/telescopes/seestar-1/control/health', r => r.fulfill(json(ok({ frames, pending: 0, assessment: { status: 'good', baseline: { fwhm: 2.4, stars: 1300 }, reasons: [] } }))));
  await page.route('**/api/telescopes/seestar-1/scope/telemetry', r => r.fulfill(json(ok({
    readAt: new Date(now).toISOString(), device: { name: 'x', model: 'S50 Pro', firmware: '9.75', system: null, focalLengthMm: 250, fNumber: 5, capabilities: [] },
    power: { batteryPercent: 90, charging: false, chargerStatus: 'Discharging', batteryTempC: 13, cpuTempC: 37, overTemp: false }, network: { signalDbm: -59, band: 5 },
    storage: { current: 'emmc', volumes: [{ name: 'emmc', freeMb: 41677, totalMb: 106291, usedPercent: 61 }] }, mount: { armClosed: false, eqMode: true, tracking: true },
    tilt: { x: 0, y: -1, z: 0, angleDeg: 90 },
    activity: { working: ['View'] }, solve: null, polar: { totalDeg: 0.85 }, filterWheel: { position: 1, names: ['dark', 'IRCUT', 'LP'], exposureSec: [2, 2, 2] }, clock: { driftSeconds: 1 },
    settings: [{ key: 'heater_enable', value: true }, { key: 'alpaca_enable', value: true }], location: { latitude: null, longitude: null }, pointing: { raHours: 6.15, decDeg: 24.39 }, cameras: { main: {}, wide: {} }, focusers: { main: {} }, events: [],
  }))));
}

/** The control-channel endpoints (battery, arm, polar alignment, the log) as they answer before a connection key is imported. */
async function mockControlChannel(page: Page, id: string) {
  await page.route('**/api/seestar/connection-key', r => r.fulfill(json(ok({ present: false, fingerprint: null, savedAt: null }))));
  await page.route(`**/api/telescopes/${id}/scope/telemetry`, r => r.fulfill(json({ ok: false, error: { code: 'NO_CONNECTION_KEY', message: 'This telescope needs the Seestar connection key.' } }, 409)));
}

const noHealth = { target: null, frames: [], pending: 0, assessment: { status: 'unknown', reasons: [], baseline: null, recent: null }, error: null };

/** n frames half a minute apart, the star size growing from 2.1 px to `endFwhm` over the second half. */
function healthFrames(n: number, endFwhm: number, stars = 900) {
  return Array.from({ length: n }, (_, i) => ({
    name: `Light_${i}.fit`, at: new Date(Date.UTC(2026, 9, 29, 1, 0, 0) + i * 30_000).toISOString(), starCount: stars,
    fwhm: i < n / 2 ? 2.1 : 2.1 + ((endFwhm - 2.1) * (i - n / 2)) / (n / 2), elongation: 1.1,
    grade: i > n - 3 ? 'fair' : 'good', flags: [],
  }));
}

const clearSky = {
  siteName: 'Prairie View, OK', hourAt: '2026-10-29T02:00:00Z', cloudCover: 5, humidity: 57, temperatureC: 14.8, dewPointC: 6.3, dewMarginC: 8.5,
  dewRisk: 'none', windKmh: 7, seeing: 4, units: { temperature: 'fahrenheit', wind: 'mph' },
  moon: { illumination: 89, altitudeDeg: 15.5, up: true, separationDeg: 30.4, verdict: 'warning' },
};

const liveStopped = { running: false, paused: false, hasImage: false, imageAt: null, startedAt: null, width: null, height: null, version: 0, error: null };

// One transparent pixel: stands in for the stack's JPEG.
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const nothingImaging = { imaging: false, source: null, objectId: null, targetName: null, session: null, offsetArcmin: null };

const ngc925Info = {
  name: 'NGC 925', type: 'Barred Spiral Galaxy', constellation: 'Triangulum', magnitude: 10.6, description: 'A galaxy.',
  ra: '02h 27m 17s', dec: '+33° 34′ 45″', distance: null, distanceLy: null, size: "10.5' x 5.9'", imageUrl: '/api/catalog/NGC925/image',
  wikiUrl: null, alsoKnownAs: [], override: null,
};

test.describe('Seestar control page', () => {
  test('says when the telescope\'s share cannot be read, instead of pretending nothing is being imaged', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({
      ...nothingImaging, source: 'position', objectId: 'M42', shareState: 'unavailable',
    }))));
    await page.goto('/control/seestar-1');
    await expect(page.getByText(/share is not readable/)).toBeVisible();
  });

  test('shows the live readout of a connected telescope', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    await expect(page.getByRole('heading', { name: 'Garden Seestar' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Connected' })).toBeVisible();
    await expect(page.getByText('05h 35m 16.5s')).toBeVisible();
    await expect(page.getByText('-05° 23′ 23″').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop all', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: /^IR( cut)?$/ })).toHaveAttribute('aria-pressed', 'true');
  });

  test('posts a go-to with the parsed coordinates', async ({ page }) => {
    await setup(page, connected);
    const slews: unknown[] = [];
    await page.route('**/api/telescopes/seestar-1/control/slew', async r => {
      slews.push(r.request().postDataJSON());
      await r.fulfill(json(ok({ ...connected, mount: { ...connected.mount, slewing: true } })));
    });
    await page.goto('/control/seestar-1');

    await expect(page.getByRole('textbox', { name: 'Right ascension' })).toHaveCount(0);
    // The position boxes are folded until asked for; most runs start from the search.
    await page.getByRole('button', { name: 'Enter coordinates' }).click();
    const goTo = page.getByRole('button', { name: 'Go to', exact: true });
    await expect(goTo).toBeDisabled();
    await page.getByRole('textbox', { name: 'Right ascension' }).fill('5h 35m 17s');
    await page.getByRole('textbox', { name: 'Declination' }).fill('-05 23 28');
    await expect(goTo).toBeEnabled();
    await goTo.click();

    await expect.poll(() => slews.length).toBe(1);
    expect(slews[0]).toMatchObject({ ra: expect.closeTo(5.588056, 4), dec: expect.closeTo(-5.391111, 4) });
    await expect(page.getByText('Moving').first()).toBeVisible();
  });

  test('refuses coordinates that cannot be parsed', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    // The position boxes are folded until asked for; most runs start from the search.
    await page.getByRole('button', { name: 'Enter coordinates' }).click();
    await page.getByRole('textbox', { name: 'Right ascension' }).fill('26h');
    await page.getByRole('textbox', { name: 'Declination' }).fill('10');
    await expect(page.getByRole('alert')).toContainText('Enter RA as hours');
    await expect(page.getByRole('button', { name: 'Go to', exact: true })).toBeDisabled();
  });

  test('goes to a coordinate pair pasted into the search box', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/explore/search**', r => r.fulfill(json(ok({ results: [], total: 0, constellation: null, locationSet: true }))));
    const slews: unknown[] = [];
    await page.route('**/api/telescopes/seestar-1/control/slew', async r => {
      slews.push(r.request().postDataJSON());
      await r.fulfill(json(ok({ ...connected, mount: { ...connected.mount, slewing: true } })));
    });
    await page.goto('/control/seestar-1');

    // As Stellarium and SIMBAD copy it out: RA then signed Dec on one line.
    await page.getByLabel('Search for an object').fill('05 35 17.3 -05 23 28');
    const typed = page.getByTestId('goto-typed-coordinates');
    await expect(typed).toContainText('05h 35m 17.3s');
    await expect(typed).toContainText('-05° 23′ 28″');
    await typed.click();
    await expect(page.getByRole('textbox', { name: 'Right ascension' })).toHaveValue('05h 35m 17.3s');
    await expect(page.getByRole('textbox', { name: 'Declination' })).toHaveValue('-05° 23′ 28″');
    await page.getByRole('button', { name: 'Go to', exact: true }).click();
    await expect.poll(() => slews.length).toBe(1);
    expect(slews[0]).toMatchObject({ ra: expect.closeTo(5.588139, 4), dec: expect.closeTo(-5.391111, 4) });
  });

  test('reads RA in degrees with a degree sign and says how it was read', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    await page.getByRole('button', { name: 'Enter coordinates' }).click();
    const ra = page.getByRole('textbox', { name: 'Right ascension' });
    await ra.fill('83.82');
    await page.getByRole('textbox', { name: 'Declination' }).fill('-5.39');
    // Too big for hours: the alert says to add a degree sign rather than a plain "not valid".
    await expect(page.getByRole('alert')).toContainText('83.82°');
    await ra.fill('83.82°');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByTestId('goto-ra-read')).toHaveText('= 05h 35m 16.8s');
    await expect(page.getByTestId('goto-dec-read')).toHaveText('= -05° 23′ 24″');
    await expect(page.getByRole('button', { name: 'Go to', exact: true })).toBeEnabled();
  });

  test('finds Uranus by name, images it with the telescope\'s planet view and drives that view\'s controls', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/explore/search**', r => r.fulfill(json(ok({ results: [], total: 0, constellation: null, locationSet: true }))));
    const asked: string[] = [];
    await page.route('**/api/telescopes/seestar-1/control/solar-system**', r => {
      const q = new URL(r.request().url()).searchParams.get('q') ?? '';
      asked.push(q);
      return r.fulfill(json(ok({
        results: /uranus/i.test(q) ? [{ id: 'uranus', name: 'Uranus', kind: 'planet', ra: 4.13939, dec: 20.8082, altitudeDeg: 41.2, azimuthDeg: 120, magnitude: 5.6 }] : [],
        locationSet: true,
      })));
    });
    let started: { solarSystem?: string; target: unknown } | null = null;
    const planet = { zoom: 1, centered: false, recording: null, lastPhoto: null as string | null };
    const state = () => ({
      running: started !== null, phase: started ? 'live' : 'idle', message: null, target: started ? 'Uranus' : null, exposureS: null,
      startedAt: null, endedAt: null, watch: null, planet: started ? planet : null,
    });
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', async r => {
      if (r.request().method() === 'POST') started = r.request().postDataJSON();
      await r.fulfill(json(ok(state())));
    });
    const posted: Array<{ path: string; body: Record<string, unknown> }> = [];
    await page.route('**/api/telescopes/seestar-1/control/native/planet/**', async r => {
      const body = r.request().postDataJSON() as Record<string, unknown>;
      const path = new URL(r.request().url()).pathname.split('/native/planet/')[1];
      posted.push({ path, body });
      if (path === 'correction') planet.centered = body.on === true;
      if (path === 'zoom') planet.zoom = body.scale as number;
      if (path === 'photo') planet.lastPhoto = 'MyWorks/Planetary_photo/2026-11-07-061345-Uranus.jpg';
      await r.fulfill(json(ok(state())));
    });
    await page.goto('/control/seestar-1');

    // "uranus" is not in the catalog; the server answers with where it is now.
    await page.getByLabel('Search for an object').fill('uranus');
    await expect.poll(() => asked.includes('uranus')).toBe(true);
    // Planets are found by searching for them.
    await page.getByRole('listitem').getByRole('button', { name: /Uranus/ }).click();
    await expect(page.getByTestId('goto-picked')).toContainText('Uranus');
    // Once something is picked, Image is the one main action; the position boxes are not offered.
    await expect(page.getByRole('button', { name: 'Enter coordinates' })).toHaveCount(0);
    const image = page.getByRole('button', { name: 'Image Uranus' });
    await expect(image).toBeEnabled();
    await image.click();

    await expect.poll(() => started?.solarSystem).toBe('uranus');
    // The planet view needs no target of ours: the server works out where the planet is.
    expect(started!.target).toBeNull();

    // The planet view's own controls replace the stacking ones.
    await expect(page.getByRole('button', { name: 'Center on target' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop stacking' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Center on target' }).click();
    await expect.poll(() => posted.find(p => p.path === 'correction')?.body).toEqual({ on: true });
    await expect(page.getByRole('button', { name: 'Centered on target' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: '4x', exact: true }).click();
    await expect.poll(() => posted.find(p => p.path === 'zoom')?.body).toEqual({ scale: 4 });
    await expect(page.getByRole('button', { name: '4x', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Save picture' }).click();
    await expect(page.getByText('MyWorks/Planetary_photo/2026-11-07-061345-Uranus.jpg')).toBeVisible();
  });

  test('a searched object shows where it is now and opens its popup', async ({ page }) => {
    await setup(page, connected);
    const m104 = { id: 'M104', name: 'Sombrero Galaxy', aliases: ['NGC4594'], type: 'Spiral Galaxy', constellation: 'Virgo', majorAxisArcmin: 8.7, ra: 12.6666, dec: -11.623 };
    await page.route('**/api/explore/search**', r => r.fulfill(json(ok({ results: [m104], total: 1, constellation: null, locationSet: true }))));
    await page.route('**/api/sites/active', r => r.fulfill(json(ok({ id: 's', name: 'Home', latitude: 41.6, longitude: -93.6, timezone: 'America/Chicago', minAlt: 20, horizonProfile: [], visibleSkyMap: [], bortleClass: null }))));
    await page.route('**/api/planner/curve/M104**', r => r.fulfill(json(ok({
      entry: { ...m104, ngcName: 'NGC4594', typeCode: 'G', magnitude: 8, commonNames: ['Sombrero Galaxy'] },
      curve: [{ time: new Date().toISOString(), alt: 30, az: 150 }], nightStart: new Date().toISOString(), nightEnd: new Date().toISOString(),
    }))));
    await page.goto('/control/seestar-1');
    await page.getByLabel('Search for an object').fill('m104');
    await page.getByRole('listitem').getByRole('button', { name: /Sombrero/ }).click();

    // Altitude depends on when the test runs, so only the shape is checked: how high (or below), then a compass point.
    await expect(page.getByTestId('goto-picked-position')).toHaveText(/(\d+° up|Below the horizon) · (north|northeast|east|southeast|south|southwest|west|northwest)$/);

    await page.getByTestId('goto-picked').getByRole('button', { name: 'Sombrero Galaxy' }).click();
    const popup = page.getByRole('dialog');
    await expect(popup.getByRole('button', { name: 'Image now' })).toBeVisible();
    await expect(popup.getByRole('button', { name: /Framing/ })).toBeVisible();
    await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/popup.png` : 'test-results/popup.png' });
    await popup.getByRole('button', { name: 'Close', exact: true }).click();
    await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/card.png` : 'test-results/card.png' });
    await page.getByRole('button', { name: 'Details' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('the start check is about the object being started, not the one picked on the Target tab', async ({ page }) => {
    await setup(page, connected);
    const at = (mins: number) => new Date(Date.now() + mins * 60_000).toISOString();
    const entry = (id: string, name: string) => ({ id, ngcName: id, name, type: 'Galaxy', typeCode: 'G', constellation: 'Virgo', magnitude: 8, majorAxisArcmin: 9, ra: 12.6666, dec: -11.623, commonNames: [name], aliases: [] });
    const curve = (id: string, name: string, alt: number) => r => r.fulfill(json(ok({ entry: entry(id, name), curve: [-60, 0, 60, 240].map(m => ({ time: at(m), alt, az: 150 })), nightStart: at(-120), nightEnd: at(480) })));
    await page.route('**/api/planner/curve/M104**', curve('M104', 'Sombrero Galaxy', 18));
    await page.route('**/api/planner/curve/M81**', curve('M81', 'Bode Galaxy', 12));
    await page.route('**/api/explore/search**', r => r.fulfill(json(ok({ results: [entry('M104', 'Sombrero Galaxy')], total: 1, constellation: null, locationSet: true }))));
    await page.route('**/api/planner/tonight**', r => r.fulfill(json(ok({
      locationSet: true, observerTimezone: 'America/Chicago', totalVisible: 1, nightStart: at(-120), nightEnd: at(480), sunset: at(-200), sunrise: at(560), moonIllumination: 15, moonPhase: 'Waxing',
      targets: [{ ...entry('M81', 'Bode Galaxy'), altNow: 55, azNow: 120, maxAlt: 80, maxAltTime: at(90), risesAt: at(-300), setsAt: at(240), isInWishlist: false, isAlreadyImaged: false, libraryObjectId: null, tonightRank: 0.9 }],
    }))));
    // The start check needs a telemetry reading; nothing else in this one is worth a warning.
    await page.route('**/api/telescopes/seestar-1/scope/telemetry', r => r.fulfill(json(ok({
      readAt: new Date().toISOString(), device: { name: 'x', model: 'S50 Pro', firmware: '9.75', system: null, focalLengthMm: 250, fNumber: 5, capabilities: [] },
      power: { batteryPercent: 90, charging: true, chargerStatus: 'Charging', batteryTempC: 13, cpuTempC: 37, overTemp: false }, network: { signalDbm: -59, band: 5 },
      storage: { current: 'emmc', volumes: [{ name: 'emmc', freeMb: 41677, totalMb: 106291, usedPercent: 61 }] }, mount: { armClosed: false, eqMode: false, tracking: true },
      tilt: { x: 0, y: 0, z: 0, angleDeg: 0 }, activity: { working: [] }, solve: null, polar: null, filterWheel: { position: 1, names: ['dark', 'IRCUT', 'LP'], exposureSec: [2, 2, 2] }, clock: { driftSeconds: 0 },
      settings: [], location: { latitude: null, longitude: null }, pointing: { raHours: 6.15, decDeg: 24.39 }, cameras: { main: {}, wide: {} }, focusers: { main: {} }, events: [],
    }))));
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok({ running: false, phase: 'idle', message: null, target: null, exposureS: null, startedAt: null, endedAt: null, watch: null }))));
    await page.goto('/control/seestar-1');
    await page.getByLabel('Search for an object').fill('m104');
    await page.getByRole('listitem').getByRole('button', { name: /Sombrero/ }).click();
    await expect(page.getByText(/18° now/).first()).toBeVisible();

    await page.getByRole('button', { name: 'Best now' }).click();
    await page.getByRole('button', { name: /^Image Bode Galaxy/ }).click();
    const check = page.getByRole('alertdialog', { name: 'Before you start' });
    await expect(check).toContainText('M81 is at 12°');
    await expect(check).not.toContainText('M104');
  });

  test('stop is a separate command that is always available while connected', async ({ page }) => {
    await setup(page, connected);
    let aborted = 0;
    await page.route('**/api/telescopes/seestar-1/control/abort', async r => {
      aborted++;
      await r.fulfill(json(ok(connected)));
    });
    await page.goto('/control/seestar-1');
    await page.getByRole('button', { name: 'Stop all', exact: true }).click();
    await expect.poll(() => aborted).toBe(1);
  });

  test('explains an unreachable telescope and offers no controls', async ({ page }) => {
    await setup(page, {
      ...connected,
      reachable: false,
      error: 'connect ECONNREFUSED',
      mount: { ...connected.mount, connected: false },
    });
    await page.goto('/control/seestar-1');
    await expect(page.getByRole('alert')).toContainText('192.168.1.221');
    // An admin can ask the telescope again, in place of a grayed-out Connect (dcdd5143).
    await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Connect', exact: true })).toHaveCount(0);
    // The sections stay as placeholders, and the bar says the telescope is not answering.
    // One red pill says it ("Unreachable", the notice), not two.
    await expect(page.getByRole('button', { name: /Unreachable/ }).first()).toBeVisible();
    await expect(page.locator('[data-link="offline"]')).toHaveCount(0);
    await expect(page.locator('[data-placeholder="offline"]')).toHaveCount(3);
    await expect(page.getByRole('button', { name: 'Park' })).toHaveCount(0);
  });

  test('after Disconnect it says so, and shows no live badge or old readings', async ({ page }) => {
    await setup(page, connected);
    let released = false;
    const letGo = { ...connected, mount: { ...connected.mount, connected: false, ra: null, dec: null } };
    await page.route('**/api/telescopes/seestar-1/control/status', r => r.fulfill(json(ok(released ? letGo : connected))));
    await page.route('**/api/telescopes/seestar-1/control/disconnect', r => { released = true; return r.fulfill(json(ok(letGo))); });
    await page.goto('/control/seestar-1');
    await expect(page.locator('[data-link="live"]')).toBeVisible();
    await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeEnabled();
    await expect(page.getByText('Not connected').first()).toBeVisible();
    await expect(page.locator('[data-link]')).toHaveCount(0);
  });

  test('says the telescope is live while it answers, with how long ago it did', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    await expect(page.locator('[data-link="live"]')).toBeVisible();
    await expect(page.locator('[data-placeholder]')).toHaveCount(0);
  });

  test('finds the downloaded app file by itself on the computer the server runs on', async ({ page }) => {
    await setup(page, connected);
    let imported = false, looks = 0;
    await page.route('**/api/seestar/connection-key', r => r.fulfill(json(ok({ present: imported, fingerprint: null, savedAt: null, sameComputer: true }))));
    await page.route('**/api/seestar/connection-key/downloaded', r => {
      if (r.request().method() === 'POST') { imported = true; return r.fulfill(json(ok({ present: true, fingerprint: 'x', savedAt: null, sameComputer: true }))); }
      looks += 1;
      return r.fulfill(json(ok({ name: 'Seestar_3.0.2.apk' })));
    });
    await page.context().route(/zwoastro|seestar\.com/, r => r.fulfill({ status: 200, contentType: 'text/html', body: '' }));
    await page.goto('/control/seestar-1');
    const download = page.getByRole('link', { name: /download page/ });
    await expect(download).toBeVisible();
    // Not before the download was asked for: a look can make macOS ask about the Downloads folder.
    expect(looks).toBe(0);
    await download.click();
    await page.bringToFront();
    await expect(page.getByText('Seestar_3.0.2.apk')).toBeVisible();
    await page.getByRole('button', { name: 'Use this file' }).click();
    await expect(page.getByText('Seestar_3.0.2.apk')).toHaveCount(0);
    expect(imported).toBe(true);
  });

  test('is not offered for a telescope it has nothing for', async ({ page }) => {
    await setup(page, connected, { ...scope, kind: 'dwarf-2' });
    await page.goto('/control/seestar-1');
    await expect(page.getByText('Add a telescope to use Control')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open Settings' })).toBeVisible();
  });

  test('shows a DWARF 3 with the shooting schedule it holds', async ({ page }) => {
    await setup(page, connected, { ...scope, name: 'Dwarf', kind: 'dwarf-3' });
    await page.route('**/api/planned-sessions/dwarf-telescopes', r => r.fulfill(json(ok([{
      id: 'seestar-1', name: 'Dwarf', kind: 'dwarf-3', modelLabel: 'DWARF 3', host: '192.168.1.221', exposures: [60], gainMin: 0, gainMax: 300,
      gainStep: 1, gains: [60], filters: ['VIS', 'Astro', 'HO'], fieldTested: true,
    }]))));
    await page.route('**/api/planned-sessions/dwarf-schedules?**', r => r.fulfill(json(ok([]))));
    await page.goto('/control/seestar-1');
    await expect(page.getByText('Dwarf has no plan stored.')).toBeVisible();
    await expect(page.getByText('Add a telescope to use Control')).toHaveCount(0);
  });

  test('deleting a DWARF 3 plan also removes its blocks from the planner, unless unticked', async ({ page }) => {
    await setup(page, connected, { ...scope, name: 'Dwarf', kind: 'dwarf-3' });
    await page.route('**/api/planned-sessions/dwarf-telescopes', r => r.fulfill(json(ok([{
      id: 'seestar-1', name: 'Dwarf', kind: 'dwarf-3', modelLabel: 'DWARF 3', host: '192.168.1.221', exposures: [60], gainMin: 0, gainMax: 300,
      gainStep: 1, gains: [60], filters: ['VIS', 'Astro', 'HO'], fieldTested: true,
    }]))));
    await page.route('**/api/planned-sessions/dwarf-schedules?**', r => r.fulfill(json(ok([{
      scheduleId: 's1.Nebulis', name: 'Nebulis 2026-12-17', state: 1, result: 0, startTime: '2026-12-17T20:00:00.000Z',
      endTime: '2026-12-17T21:00:00.000Z', locked: false, fromNebulis: true, tasks: [],
    }]))));
    const deletes: string[] = [];
    await page.route('**/api/planned-sessions/dwarf-schedules/**', r => {
      const url = new URL(r.request().url());
      deletes.push(`${r.request().method()} ${url.searchParams.get('removeBlocks')}`);
      return r.fulfill(json(ok({ deleted: true, blocksRemoved: url.searchParams.get('removeBlocks') === '1' ? 2 : 0 })));
    });
    await page.goto('/control/seestar-1');

    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    const box = page.getByRole('checkbox', { name: /Also remove its blocks from the planner/ });
    await expect(box).toBeChecked();
    await expect(page.getByRole('button', { name: 'Load' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Yes, delete' }).click();
    await expect(page.getByText('2 blocks removed from the planner.')).toBeVisible();

    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await box.click();
    await expect(box).not.toBeChecked();
    await page.getByRole('button', { name: 'Yes, delete' }).click();
    await expect.poll(() => deletes).toEqual(['DELETE 1', 'DELETE null']);
    await expect(page.getByText(/removed from the planner/)).toHaveCount(0);
  });

  test('the old address opens the same telescope at its new one', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/telescopes/seestar-1/control?tab=setup');
    await expect(page).toHaveURL(/\/control\/seestar-1\?tab=setup$/);
    await expect(page.getByRole('heading', { name: 'Garden Seestar' })).toBeVisible();
  });

  test('/control opens the telescope that answers, and the Control tab is in the main nav', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/telescopes/status/all', r => r.fulfill(json(ok([
      { id: 'seestar-1', name: 'Garden Seestar', color: '#14b8a6', kind: 'seestar-s50-pro', hostname: '192.168.1.221', configured: true, online: true, latencyMs: 12, checkedAt: null, transportKind: 'smb' },
    ]))));
    await page.goto('/library');
    await page.locator('nav').getByRole('link', { name: 'Control' }).click();
    await expect(page).toHaveURL(/\/control\/seestar-1$/);
    await expect(page.getByRole('heading', { name: 'Garden Seestar' })).toBeVisible();
  });

  test('switches between telescopes from the row at the top, keeping the tab', async ({ page }) => {
    const second = { ...scope, id: 'seestar-2', name: 'Roof Seestar', color: '#f97316' };
    await setup(page, connected);
    await page.route('**/api/telescopes', r => r.fulfill(json(ok([scope, second]))));
    await page.route('**/api/telescopes/seestar-2/control/status', r => r.fulfill(json(ok({ ...connected, name: 'Seestar S50 Pro_roof' }))));
    await page.route('**/api/telescopes/seestar-2/live-stack/status', r => r.fulfill(json(ok(liveStopped))));
    await page.route('**/api/telescopes/seestar-2/control/target', r => r.fulfill(json(ok(nothingImaging))));
    await page.route('**/api/telescopes/seestar-2/control/health', r => r.fulfill(json(ok(noHealth))));
    await page.route('**/api/telescopes/seestar-2/control/conditions', r => r.fulfill(json(ok(null))));
    await mockControlChannel(page, 'seestar-2');

    await page.goto('/control/seestar-1?tab=instruments');
    const switcher = page.getByRole('navigation', { name: 'Telescopes' });
    await expect(switcher.getByRole('link', { name: /Garden Seestar/ })).toHaveAttribute('aria-current', 'page');
    await switcher.getByRole('link', { name: /Roof Seestar/ }).click();
    await expect(page).toHaveURL(/\/control\/seestar-2\?tab=instruments$/);
    await expect(page.getByRole('heading', { name: 'Roof Seestar' })).toBeVisible();
    await expect(switcher.getByRole('link', { name: /Roof Seestar/ })).toHaveAttribute('aria-current', 'page');
  });

  test('Settings links a Seestar to its control page', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/settings?tab=hardware');
    await page.getByRole('link', { name: 'Control this telescope' }).click();
    await expect(page).toHaveURL(/\/control\/seestar-1$/);
  });

  test('puts the picture upper left, the quick controls and the mount beside it, and the mission card on the right', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    const live = page.getByRole('heading', { name: 'Live stack' });
    const quick = page.getByRole('heading', { name: 'Right now' });
    const mount = page.getByRole('heading', { name: 'Mount' });
    const mission = page.getByRole('region', { name: 'Imaging mission' });
    await expect(quick).toBeVisible();
    const [q, m, c, p] = [await quick.boundingBox(), await mount.boundingBox(), await mission.boundingBox(), await page.getByRole('img', { name: 'The stack the telescope is building' }).or(page.getByText(/Waiting for the telescope/)).first().boundingBox()];
    await expect(live).toBeAttached();
    // The quick controls sit to the right of the picture and the mount under them, in the same column, so the tall picture leaves no gap
    // beside it; the mission card is further right again.
    expect(q!.x).toBeGreaterThan(p!.x + 150);
    expect(c!.x).toBeGreaterThan(q!.x + 100);
    expect(m!.x).toBeGreaterThan(p!.x + 150);
    expect(m!.y).toBeGreaterThan(q!.y);
  });

  test('Best right now lists what is up, in the Planner\'s order, and Image sends the telescope to it', async ({ page }) => {
    await setup(page, connected);
    const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
    const target = (id: string, name: string, alt: number, rank: number) => ({
      id, ngcName: id, name, type: 'Galaxy', typeCode: 'G', constellation: 'Taurus', magnitude: 8.2, majorAxisArcmin: 20, ra: 3.79, dec: 24.1, commonNames: [name],
      altNow: alt, azNow: 120, maxAlt: 80, maxAltTime: at(90), risesAt: at(-300), setsAt: at(240), isInWishlist: false, isAlreadyImaged: false, libraryObjectId: null, tonightRank: rank,
    });
    await page.route('**/api/planner/tonight**', r => r.fulfill(json(ok({
      locationSet: true, observerTimezone: 'America/Chicago', totalVisible: 3, nightStart: at(-120), nightEnd: at(480), sunset: at(-200), sunrise: at(560), moonIllumination: 15, moonPhase: 'Waxing',
      targets: [target('M31', 'Andromeda Galaxy', 45, 0.6), target('M45', 'Pleiades', 70, 0.9), target('LOW', 'Too low', 12, 0.99)],
    }))));
    let started: { target: { name: string; ra: number; dec: number }; exposureS: number } | null = null;
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', async r => {
      if (r.request().method() === 'POST') started = r.request().postDataJSON();
      await r.fulfill(json(ok({ running: started !== null, phase: started ? 'aiming' : 'idle', message: null, target: started?.target.name ?? null, exposureS: 10, startedAt: null, endedAt: null, watch: null })));
    });
    await page.goto('/control/seestar-1');
    await page.getByRole('button', { name: 'Best now' }).click();
    const rows = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Image' }) });
    // Highest rank first; the one below 30 degrees is not offered.
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('Pleiades');
    await expect(rows.nth(1)).toContainText('Andromeda Galaxy');
    await expect(page.getByText('Too low')).toHaveCount(0);
    // Nothing moves for three seconds, and Undo takes it back.
    await rows.first().getByRole('button', { name: 'Image' }).click();
    await expect(rows.first()).toContainText(/Slewing in [123] s/);
    await expect(rows.nth(1).getByRole('button', { name: 'Image' })).toBeDisabled();
    await rows.first().getByRole('button', { name: 'Undo' }).click();
    await expect(rows.first()).not.toContainText('Slewing');
    await page.waitForTimeout(3500);
    expect(started).toBeNull();
    // Leaving the list takes it back too.
    await rows.first().getByRole('button', { name: 'Image' }).click();
    await page.getByRole('button', { name: 'Target', exact: true }).click();
    await page.waitForTimeout(3500);
    expect(started).toBeNull();
    await page.getByRole('button', { name: 'Best now' }).click();
    await rows.first().getByRole('button', { name: 'Image' }).click();
    await expect.poll(() => started?.target.name).toBe('M45');
    expect(started!.exposureS).toBe(10);
    // The card goes back to the target view, with the object in the Aim step.
    await expect(page.getByRole('button', { name: 'Target', exact: true })).toHaveAttribute('aria-pressed', 'true');
  });

  test('Escape does not close the stop prompt while the stop is being sent', async ({ page }) => {
    await setup(page, connected);
    const at = new Date(Date.now() + 60 * 60_000).toISOString();
    // Dark has already started: before it, Best right now offers nothing.
    const darkSince = new Date(Date.now() - 60 * 60_000).toISOString();
    await page.route('**/api/planner/tonight**', r => r.fulfill(json(ok({
      locationSet: true, observerTimezone: 'America/Chicago', totalVisible: 1, nightStart: darkSince, nightEnd: at, sunset: at, sunrise: at,
      moonIllumination: 15, moonPhase: 'Waxing',
      targets: [{
        id: 'M45', ngcName: 'M45', name: 'Pleiades', type: 'Emission nebula', typeCode: 'EN', constellation: 'Taurus', magnitude: 1.6,
        majorAxisArcmin: 110, ra: 3.79, dec: 24.1, commonNames: ['Pleiades'], altNow: 70, azNow: 120, maxAlt: 80, maxAltTime: at,
        risesAt: at, setsAt: at, isInWishlist: false, isAlreadyImaged: false, libraryObjectId: null, tonightRank: 0.9,
      }],
    }))));
    // The telescope is already imaging with its own app: the share says so, but no Nebulis run is tracked.
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({
      imaging: true, source: 'share', objectId: 'M42', targetName: 'M42', offsetArcmin: 1,
      session: { frames: 12, integrationS: 120, exposureS: 10, filter: 'LP', lastFrameAt: at, secondsSinceLastFrame: 5 },
    }))));
    await page.route('**/api/telescopes/seestar-1/control/abort', r => r.fulfill(json(ok(connected))));
    await page.route('**/api/telescopes/seestar-1/control/abort', () => { /* never answers */ });
    await page.goto('/control/seestar-1');
    await page.getByRole('button', { name: 'Best now' }).click();
    await page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Image' }) }).first().getByRole('button', { name: 'Image' }).click();
    const prompt = page.getByRole('alertdialog', { name: 'Stop the current run?' });
    await prompt.getByRole('button', { name: 'Stop and image' }).click();
    await expect(prompt.getByRole('button', { name: /Stopping/ })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(prompt).toBeVisible();
  });

  test('asks before Best right now replaces a run, and uses the object kind for the LP filter', async ({ page }) => {
    await setup(page, connected);
    const at = new Date(Date.now() + 60 * 60_000).toISOString();
    // Dark has already started: before it, Best right now offers nothing.
    const darkSince = new Date(Date.now() - 60 * 60_000).toISOString();
    await page.route('**/api/planner/tonight**', r => r.fulfill(json(ok({
      locationSet: true, observerTimezone: 'America/Chicago', totalVisible: 1, nightStart: darkSince, nightEnd: at, sunset: at, sunrise: at,
      moonIllumination: 15, moonPhase: 'Waxing',
      targets: [{
        id: 'M45', ngcName: 'M45', name: 'Pleiades', type: 'Emission nebula', typeCode: 'EN', constellation: 'Taurus', magnitude: 1.6,
        majorAxisArcmin: 110, ra: 3.79, dec: 24.1, commonNames: ['Pleiades'], altNow: 70, azNow: 120, maxAlt: 80, maxAltTime: at,
        risesAt: at, setsAt: at, isInWishlist: false, isAlreadyImaged: false, libraryObjectId: null, tonightRank: 0.9,
      }],
    }))));
    // The telescope is already imaging with its own app: the share says so, but no Nebulis run is tracked.
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({
      imaging: true, source: 'share', objectId: 'M42', targetName: 'M42', offsetArcmin: 1,
      session: { frames: 12, integrationS: 120, exposureS: 10, filter: 'LP', lastFrameAt: at, secondsSinceLastFrame: 5 },
    }))));
    await page.route('**/api/telescopes/seestar-1/control/abort', r => r.fulfill(json(ok(connected))));
    let started: { target: { name: string }; lightPollutionFilter?: boolean } | null = null;
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', async r => {
      if (r.request().method() === 'POST') {
        started = r.request().postDataJSON();
        await r.fulfill(json(ok({ running: true, phase: 'aiming', message: null, target: started?.target.name ?? null, exposureS: 10, startedAt: at, endedAt: null, watch: null })));
        return;
      }
      await r.fulfill(json(ok(null)));
    });

    await page.goto('/control/seestar-1');
    await page.getByRole('button', { name: 'Best now' }).click();
    const row = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Image' }) }).first();
    await row.getByRole('button', { name: 'Image' }).click();
    const prompt = page.getByRole('alertdialog', { name: 'Stop the current run?' });
    await expect(prompt).toBeVisible();
    expect(started).toBeNull();
    // A dialog: focus starts on the safe answer, stays inside, and Escape says no.
    await expect(prompt.getByRole('button', { name: 'Keep imaging' })).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(prompt.getByRole('button', { name: 'Keep imaging' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(prompt).toHaveCount(0);
    expect(started).toBeNull();
    await row.getByRole('button', { name: 'Image' }).click();
    await prompt.getByRole('button', { name: 'Stop and image' }).click();
    await expect.poll(() => started?.target.name).toBe('M45');
    // An emission nebula gets the telescope's dual-band LP filter, even if the stored choice was for something else.
    expect(started!.lightPollutionFilter).toBe(true);
  });

  test('sets the telescope clock from Instruments', async ({ page }) => {
    await setupFullRun(page);
    const now = new Date().toISOString();
    const telemetry = {
      readAt: now, device: { name: 'x', model: 'S50 Pro', firmware: '9.75', system: null, focalLengthMm: 250, fNumber: 5, capabilities: [] },
      power: { batteryPercent: 90, charging: false, chargerStatus: 'Discharging', batteryTempC: 13, cpuTempC: 37, overTemp: false }, network: { signalDbm: -59, band: 5 },
      storage: { current: 'emmc', volumes: [{ name: 'emmc', freeMb: 41677, totalMb: 106291, usedPercent: 61 }] }, mount: { armClosed: false, eqMode: true, tracking: true },
      tilt: { x: 0, y: -1, z: 0, angleDeg: 90 },
      activity: { working: [], viewMode: null, viewState: null }, solve: null, polar: { totalDeg: 0.85 }, filterWheel: { position: 1, names: ['dark', 'IRCUT', 'LP'], exposureSec: [2, 2, 2] },
      clock: { iso: now, timeZone: 'America/Chicago', driftSeconds: 0 }, settings: [{ key: 'heater_enable', value: true }], location: { latitude: null, longitude: null },
      pointing: { raHours: 6.15, decDeg: 24.39 }, cameras: { main: { gain: 200, temperatureC: 18.5 }, wide: {} }, focusers: { main: {} }, events: [],
    };
    let posted = 0;
    // The button only shows when the clock is off (more than 30 s) or unknown, so the page starts 90 s out; the sync reply is in sync.
    const drifted = { ...telemetry, clock: { ...telemetry.clock, driftSeconds: 90 } };
    await page.route('**/api/telescopes/seestar-1/scope/telemetry', r => r.fulfill(json(ok(drifted))));
    await page.route('**/api/telescopes/seestar-1/scope/time', r => { posted += 1; return r.fulfill(json(ok(telemetry))); });
    await page.goto('/control/seestar-1?tab=instruments');
    await page.getByRole('button', { name: 'Sync clock' }).click();
    await expect(page.getByText('Clock set.')).toBeVisible();
    expect(posted).toBe(1);
  });

  test('fixes a clock and a position that are off from the readiness list', async ({ page }) => {
    await setupFullRun(page);
    const now = new Date().toISOString();
    const telemetry = {
      readAt: now, device: { name: 'x', model: 'S50 Pro', firmware: '9.75', system: null, focalLengthMm: 250, fNumber: 5, capabilities: [] },
      power: { batteryPercent: 90, charging: false, chargerStatus: 'Discharging', batteryTempC: 13, cpuTempC: 37, overTemp: false }, network: { signalDbm: -59, band: 5 },
      storage: { current: 'emmc', volumes: [{ name: 'emmc', freeMb: 41677, totalMb: 106291, usedPercent: 61 }] }, mount: { armClosed: false, eqMode: true, tracking: true },
      tilt: { x: 0, y: -1, z: 0, angleDeg: 90 },
      activity: { working: [], viewMode: null, viewState: null }, solve: null, polar: { totalDeg: 0.85 }, filterWheel: { position: 1, names: ['dark', 'IRCUT', 'LP'], exposureSec: [2, 2, 2] },
      clock: { iso: now, timeZone: 'America/Chicago', driftSeconds: 0 }, settings: [{ key: 'heater_enable', value: true }], location: { latitude: null, longitude: null },
      pointing: { raHours: 6.15, decDeg: 24.39 }, cameras: { main: { gain: 200, temperatureC: 18.5 }, wide: {} }, focusers: { main: {} }, events: [],
    };
    let posted = 0;
    const drifted = { ...telemetry, clock: { ...telemetry.clock, driftSeconds: 90 }, location: { latitude: 43.1, longitude: -93.6 } };
    await page.route('**/api/telescopes/seestar-1/scope/telemetry', r => r.fulfill(json(ok(drifted))));
    await page.route('**/api/telescopes/seestar-1/scope/time', r => { posted += 1; return r.fulfill(json(ok(telemetry))); });
    await page.goto('/control/seestar-1');
    // The gauge beside the picture, by its label. Until the status arrives there is only one in a card that is then hidden,
    // and a click that picked that one waits on it for good.
    await page.getByRole('button', { name: /^Readiness: / }).click();
    await expect(page.getByText(/\d+ (mi|km) from Backyard/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send site location' })).toBeVisible();
    await page.getByRole('button', { name: 'Sync clock' }).click();
    // The reply is in sync and has no position, so both rows leave the list.
    await expect(page.getByRole('button', { name: 'Sync clock' })).toHaveCount(0);
    expect(posted).toBe(1);
  });

  test('shows the telescope\'s own stacked and dropped frame counts during a run', async ({ page }) => {
    await setupFullRun(page);
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok({
      running: true, phase: 'stacking', message: null, target: 'M35', exposureS: 10, startedAt: new Date().toISOString(), endedAt: null, watch: null,
      stack: { stacked: 12, dropped: 1 },
    }))));
    await page.goto('/control/seestar-1');
    await expect(page.getByText('12 / 1')).toBeVisible();
  });

  test('words the telescope\'s own autofocus by where it started and ended, with no made-up star size', async ({ page }) => {
    await setup(page, connected);
    const done = { running: false, phase: 'done', outcome: 'focused', samples: [], startPosition: 996, finalPosition: 1500, fwhmBefore: null, fwhmAfter: null, durationS: 28, startedAt: new Date().toISOString(), message: null };
    await page.route('**/api/telescopes/seestar-1/control/autofocus', r => r.fulfill(json(ok(r.request().method() === 'POST' ? done : done))));
    await page.goto('/control/seestar-1');
    await page.getByRole('button', { name: 'Focus', exact: true }).click();
    const focus = page.getByRole('dialog', { name: 'Focus' });
    await focus.getByRole('button', { name: 'Autofocus' }).click();
    await expect(focus.getByText('Focus 996 → 1500 in 28 s.')).toBeVisible();
  });

  test('shows that a go to is moving the telescope while the request is still running', async ({ page }) => {
    await setup(page, connected);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/telescopes/seestar-1/control/slew', async r => {
      await gate;
      await r.fulfill(json(ok(connected)));
    });
    await page.goto('/control/seestar-1');
    // The position boxes are folded until asked for; most runs start from the search.
    await page.getByRole('button', { name: 'Enter coordinates' }).click();
    await page.getByPlaceholder('05h 35m 16s').fill('05h 35m 16s');
    await page.getByPlaceholder('-05° 23′ 23″').fill('-05° 23′ 23″');
    await page.getByRole('button', { name: 'Go to', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Slewing the telescope' })).toBeVisible();
    release();
    await expect(page.getByRole('status').filter({ hasText: 'Slewing the telescope' })).toHaveCount(0, { timeout: 10_000 });
  });

  test('the wide-angle button asks for that camera, and says so when the telescope has no picture from it', async ({ page }) => {
    await page.clock.install();
    await setup(page, connected);
    const asked: string[] = [];
    const started = new Date(Date.now()).toISOString();
    await page.route('**/api/telescopes/seestar-1/live-stack/status**', r => { asked.push(r.request().url()); return r.fulfill(json(ok({ ...liveStopped, running: true, startedAt: started }))); });
    await page.route('**/api/telescopes/seestar-1/live-stack/watch**', r => r.fulfill(json(ok({ ...liveStopped, running: true, startedAt: started }))));
    await page.goto('/control/seestar-1');
    const picture = page.locator('section', { has: page.getByRole('heading', { name: 'Live stack' }) });
    await page.getByRole('button', { name: 'Camera', exact: true }).click();
    await page.getByRole('radio', { name: 'Wide-angle camera' }).click();
    await expect.poll(() => asked.some(url => url.includes('camera=wide'))).toBe(true);
    await expect(picture.getByText(/Waiting for the wide-angle camera/)).toBeVisible();
    // A fetch gives up after a while: the spinner is replaced by what the telescope said.
    await page.clock.fastForward(60_000);
    await expect(picture.getByText(/has no picture right now/)).toBeVisible();
  });

  test('says on the picture whether it is live, and that it is old when the telescope stopped sending', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/telescopes/seestar-1/live-stack/preview.jpg**', r => r.fulfill({ status: 200, contentType: 'image/png', body: pixel }));
    const picture = page.locator('section', { has: page.getByRole('heading', { name: 'Live stack' }) });
    const status = (imageAt: string, extra: object = {}) => ({ ...liveStopped, running: true, hasImage: true, version: 3, imageAt, ...extra });

    await page.route('**/api/telescopes/seestar-1/live-stack/status', r => r.fulfill(json(ok(status(new Date().toISOString())))));
    await page.goto('/control/seestar-1');
    await expect(picture.getByRole('img', { name: 'The stack the telescope is building' })).toBeVisible();
    // The test picture is one pixel wide, so the badge is attached but has no room to show.
    await expect(picture.getByText('Live', { exact: true })).toBeAttached();
    // It sits at the bottom right of the picture. Which camera it is from is chosen inside the Camera tool, not on the picture or as a button of its own.
    const [badge, frame] = [await picture.getByText('Live', { exact: true }).boundingBox(), await picture.locator('.aspect-\\[9\\/16\\]').boundingBox()];
    expect(badge!.y).toBeGreaterThan(frame!.y + frame!.height / 2);
    expect(badge!.x).toBeGreaterThan(frame!.x + frame!.width / 2);
    // The annotate toggle is the twin of the enlarge button: one size, one line, so it never reads as a different kind of control.
    const [annotateBox, enlargeBox] = [
      await picture.getByRole('button', { name: 'Name the objects in this image' }).boundingBox(),
      await picture.getByRole('button', { name: 'Enlarge picture' }).boundingBox(),
    ];
    expect(annotateBox!.width).toBe(enlargeBox!.width);
    expect(annotateBox!.height).toBe(enlargeBox!.height);
    expect(annotateBox!.y).toBe(enlargeBox!.y);
    await expect(page.getByRole('radiogroup', { name: 'Picture source' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Camera', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Camera' }).getByRole('radiogroup', { name: 'Picture source' })).toBeVisible();
    await page.keyboard.press('Escape');

    // Parked or stopped: the last picture stays, and it says how old it is instead of looking live.
    await page.route('**/api/telescopes/seestar-1/live-stack/status', r => r.fulfill(json(ok(status(new Date(Date.now() - 20 * 60_000).toISOString())))));
    await page.reload();
    await expect(picture.getByText(/^Last frame/)).toBeAttached();
    await expect(picture.getByText('Live', { exact: true })).toHaveCount(0);

    // While a run should be adding frames, the same silence is a problem and is worded as one.
    const aRun = { message: null, target: 'M35', exposureS: 10, startedAt: new Date(Date.now() - 3600_000).toISOString(), endedAt: null, watch: null };
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok({ ...aRun, running: true, phase: 'stacking' }))));
    await page.reload();
    await expect(picture.getByText(/No new frame since/)).toBeAttached();
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok({ ...aRun, running: false, phase: 'idle', target: null }))));

    // A frame from an earlier day says which day, so last night's time is not read as this morning's.
    await page.route('**/api/telescopes/seestar-1/live-stack/status', r => r.fulfill(json(ok(status('2026-01-05T12:00:00.000Z')))));
    await page.reload();
    await expect(picture.getByText(/Last frame .*Jan.*5/)).toBeAttached();

    // The telescope was already holding this frame and it carries no time: it is never called live.
    await page.route('**/api/telescopes/seestar-1/live-stack/status', r => r.fulfill(json(ok({ ...liveStopped, running: true, hasImage: true, version: 3, imageAt: null }))));
    await page.reload();
    await expect(picture.getByText('Old frame, time unknown')).toBeAttached();
    await expect(picture.getByText('Live', { exact: true })).toHaveCount(0);

    // The picture is drawn as the telescope sends it, so there is no brightness to choose and nothing to pause.
    await expect(picture.getByRole('radiogroup', { name: 'Brightness' })).toHaveCount(0);
    await expect(picture.getByRole('button', { name: 'Pause' })).toHaveCount(0);
  });

  test('a pinch zooms the live picture, small and enlarged, and a click or a plain wheel does not', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/telescopes/seestar-1/live-stack/preview.jpg**', r => r.fulfill({ status: 200, contentType: 'image/png', body: pixel }));
    await page.route('**/api/telescopes/seestar-1/live-stack/status', r => r.fulfill(json(ok({ ...liveStopped, running: true, hasImage: true, version: 3, imageAt: new Date().toISOString() }))));
    await page.goto('/control/seestar-1');
    const picture = page.locator('section', { has: page.getByRole('heading', { name: 'Live stack' }) });
    const image = picture.getByRole('img', { name: 'The stack the telescope is building' });
    await expect(image).toBeVisible();
    const reset = page.getByRole('button', { name: 'Reset zoom' });
    const pinch = async (deltaY: number) => {
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, deltaY);
      await page.keyboard.up('Control');
    };

    // Small picture: a trackpad pinch (Ctrl and wheel) zooms; a plain wheel is left to the page.
    const box = (await picture.locator('.aspect-\\[9\\/16\\]').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -400);
    await expect(reset).toHaveCount(0);
    await pinch(-300);
    await expect(reset).toBeVisible();
    await expect(reset).toContainText('\u00d7');
    const frame = picture.locator('.aspect-\\[9\\/16\\]');
    await expect(frame).toBeVisible();
    await reset.click();
    await expect(reset).toHaveCount(0);

    // A click still opens it enlarged, and there a pinch and the wheel both zoom.
    await page.getByRole('button', { name: 'Enlarge picture' }).click();
    const dialog = page.getByRole('dialog', { name: 'Live picture, enlarged' });
    await expect(dialog.getByRole('img')).toBeVisible();
    const big = (await dialog.getByRole('img').boundingBox())!;
    expect(big.width).toBeGreaterThan(100);
    expect(big.height).toBeGreaterThan(100);
    await page.mouse.move(big.x + big.width / 2, big.y + big.height / 2);
    await page.mouse.wheel(0, -400);
    await expect(dialog.getByRole('button', { name: 'Reset zoom' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Reset zoom' }).click();
    await expect(dialog.getByRole('button', { name: 'Reset zoom' })).toHaveCount(0);
    await pinch(-300);
    await expect(dialog.getByRole('button', { name: 'Reset zoom' })).toBeVisible();
  });

  test('the Go to search finds an object by common name or catalog number, leads with the common name, and fills the position', async ({ page }) => {
    await setup(page, connected);
    const row = (id: string, name: string, aliases: string[], type: string, constellation: string, ra: number, dec: number) => ({
      id, name, designation: id, aliases, type, typeCode: 'Cl+N', category: null, constellation, magnitude: 4, majorAxisArcmin: 90, ra, dec, thumbUrl: '',
      showpiece: 1, isShowpiece: true, visibility: null, tonightScore: null, fit: null, isInWishlist: false, isImaged: false, libraryObjectId: null,
    });
    const asked: string[] = [];
    await page.route('**/api/explore/search**', async r => {
      asked.push(new URL(r.request().url()).searchParams.get('q') ?? '');
      await r.fulfill(json(ok({
        results: [row('M42', 'Orion Nebula', ['NGC1976', 'SH2-281'], 'Emission Nebula', 'Orion', 5.587911, -5.389667), row('M35', 'M35', ['NGC2168'], 'Open Cluster', 'Gemini', 6.151406, 24.338639)],
        total: 2, constellation: null, locationSet: true,
      })));
    });
    await page.goto('/control/seestar-1');
    await page.getByRole('searchbox').first().fill('orion');
    // The Tonight card lists the best targets by name too, so the search result is the one that also names its type.
    const orion = page.getByRole('button', { name: /Orion Nebula/ }).filter({ hasText: 'Emission Nebula' });
    await expect(orion).toBeVisible();
    // The common name leads and the number follows it, once; with no common name the number leads and is not repeated.
    await expect(orion).toContainText('M42 \u00b7 NGC1976 \u00b7 SH2-281 \u00b7 Emission Nebula \u00b7 Orion');
    const m35 = page.getByRole('button', { name: /M35/ });
    await expect(m35).toContainText('NGC2168 \u00b7 Open Cluster \u00b7 Gemini');
    expect((await m35.innerText()).match(/M35/g)).toHaveLength(1);
    expect(asked).toContain('orion');
    const slews: Array<{ ra: number; dec: number }> = [];
    await page.route('**/api/telescopes/seestar-1/control/slew', async r => {
      slews.push(r.request().postDataJSON());
      await r.fulfill(json(ok(connected)));
    });
    await orion.click();
    // A pick leaves Image as the main action. Go to alone is a quiet link, and it carries the picked object's position.
    await expect(page.getByRole('button', { name: 'Enter coordinates' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Go to', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Go to only, without imaging' }).click();
    await expect.poll(() => slews.length).toBe(1);
    expect(slews[0]).toMatchObject({ ra: expect.closeTo(5.587911, 2), dec: expect.closeTo(-5.389667, 2) });
  });

  test('the whole picture is on screen on a laptop, a little larger than it was, and the page never scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    const frame = page.getByText(/Waiting for the telescope/).first().locator('xpath=ancestor::div[contains(@class,"aspect-")]');
    await expect(frame).toBeVisible();
    const box = (await frame.boundingBox())!;
    // It was 315 by 560 in this window, cut off by the fold.
    expect(box.width).toBeGreaterThan(340);
    expect(box.y + box.height).toBeLessThanOrEqual(830);
    expect(Math.abs(box.height / box.width - 16 / 9)).toBeLessThan(0.02);

    for (const [width, height] of [[390, 844], [820, 1180], [1024, 768], [1280, 720], [1470, 830], [1920, 1080], [2560, 1440]]) {
      await page.setViewportSize({ width, height });
      const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      expect(fits, `no sideways scroll at ${width} wide`).toBe(true);
      const sized = (await frame.boundingBox())!;
      expect(sized.width, `picture is usable at ${width} wide`).toBeGreaterThan(220);
    }
  });

  test('never shows the name the telescope calls itself, which can be its firmware\'s', async ({ page }) => {
    await setup(page, { ...connected, name: 'ASI AIR imager' });
    await page.goto('/control/seestar-1');
    await expect(page.getByRole('heading', { name: 'Mount' })).toBeVisible();
    await expect(page.getByText('ASI AIR')).toHaveCount(0);
  });

  test('stacks the picture above the mount on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    const picture = await page.getByText(/Waiting for the telescope/).first().boundingBox();
    const mount = await page.getByRole('heading', { name: 'Mount' }).boundingBox();
    expect(mount!.y).toBeGreaterThan(picture!.y + 100);
  });

  test('everything fits the window with no page scroll, on a small laptop and up, even mid-run with every gauge filled', async ({ page }) => {
    await setupFullRun(page);
    await page.goto('/control/seestar-1');
    // Webfonts change every label's height; measure after they have settled, not on a timer.
    await page.evaluate(() => document.fonts.ready);
    const frame = page.getByRole('img', { name: 'The stack the telescope is building' }).locator('xpath=ancestor::div[contains(@class,"aspect-")]');
    await expect(frame).toBeVisible();
    await expect(page.getByRole('region', { name: 'Sky now' })).toBeVisible();
    for (const [width, height] of [[1280, 720], [1366, 768], [1470, 830], [1920, 1080], [2560, 1440]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(100);
      await expect.poll(() => page.evaluate(() => {
        const over = document.documentElement.scrollHeight - innerHeight;
        if (over <= 0) return 0;
        return [...document.querySelectorAll<HTMLElement>('main *')].filter(e => e.getBoundingClientRect().bottom > innerHeight + 1).slice(-8).map(e => `${e.tagName}.${String(e.className).slice(0, 60)} bottom=${Math.round(e.getBoundingClientRect().bottom)} h=${Math.round(e.getBoundingClientRect().height)}`);
      }), { message: `no page scroll at ${width}x${height}`, timeout: 15_000 }).toBe(0);
      await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[role=tabpanel] *')].filter(e => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).length), { message: `no column scroll at ${width}x${height}` }).toBe(0);
      const box = (await frame.boundingBox())!;
      expect(box.y + box.height, `picture on screen at ${width}x${height}`).toBeLessThanOrEqual(height);
    }

    // A small window stacks the columns: the page still does not scroll, and the right side scrolls by itself.
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(100);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight), { message: 'no page scroll at 1024x768', timeout: 15_000 }).toBeLessThanOrEqual(0);

    // A phone scrolls down, as it has to, and never sideways, with nothing wider than the screen even out of sight.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 'nothing wider than a phone').toBeLessThanOrEqual(0);
  });

  test('a warning is in the toolbar, moves and covers nothing, and stays dismissed when its wording changes', async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1470, height: 830 });
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    const mission = page.getByRole('region', { name: 'Imaging mission' });
    await expect(mission).toBeVisible();
    const before = (await mission.boundingBox())!;
    const bar = page.getByRole('region', { name: 'What the telescope is doing' });
    await expect(bar.getByText('Connected', { exact: true }).first()).toBeVisible();

    let sinceS = 420;
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({ ...nothingImaging, stalled: { sinceS } }))));
    // The page asks again every 15 seconds.
    const nextPoll = async () => { await page.clock.fastForward(16_000); await page.waitForTimeout(300); };
    await page.reload();
    const pill = bar.getByRole('button', { name: /No frames for 7 min/ });
    await expect(pill).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'No new frame for 7 minutes' })).toBeAttached();
    // Nothing floats over the page or moves. (The banner no longer names plain tracking; the Mount card does.)
    expect((await mission.boundingBox())!.y).toBe(before.y);

    // Pressing it opens the list, where it can be dismissed.
    await pill.click();
    await bar.getByText(/lost tracking/).first().waitFor();
    await bar.getByRole('button', { name: 'Dismiss' }).click();
    await expect(pill).toHaveCount(0);
    await expect(bar.getByText('Connected', { exact: true }).first()).toBeVisible();

    // A minute later the sentence has changed, and it is still the same warning: this is what used to bring it back every minute.
    sinceS = 480;
    await nextPoll();
    await expect(bar.getByRole('button', { name: /No frames for/ })).toHaveCount(0);

    // Dismissed ones wait behind the bell.
    await bar.getByRole('button', { name: /Show messages/ }).click();
    await expect(bar.getByText(/No new frame for 8 minutes/).first()).toBeVisible();
    await page.keyboard.press('Escape');

    // The problem clears, then happens again: that one shows.
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok(nothingImaging))));
    await nextPoll();
    // The stalled warning is gone; a standing notice (here, no telemetry readings) may still sit behind the bell.
    await expect(bar.getByRole('button', { name: /No frames for/ })).toHaveCount(0);
    sinceS = 600;
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({ ...nothingImaging, stalled: { sinceS } }))));
    await nextPoll();
    await expect(bar.getByRole('button', { name: /No frames for 10 min/ })).toBeVisible();
  });

  test('says the stack stopped when the telescope ended it, with a way to start again', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setupFullRun(page);
    const starts: unknown[] = [];
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', async r => {
      if (r.request().method() === 'POST') {
        starts.push(r.request().postDataJSON());
        return r.fulfill(json(ok({ running: true, phase: 'stacking', message: null, target: 'M35', exposureS: 10, startedAt: '2026-11-05T10:00:00Z', endedAt: null, watch: null })));
      }
      return r.fulfill(json(ok({ running: false, phase: 'ended', message: null, target: 'M35', exposureS: 10, startedAt: '2026-11-05T09:00:00Z', endedAt: new Date(Date.now() - 60_000).toISOString(), watch: null })));
    });
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({ ...nothingImaging, stalled: { sinceS: 1800 } }))));
    await page.goto('/control/seestar-1');
    const panel = page.getByRole('region', { name: 'Imaging mission' });
    await expect(panel.getByText(/Stack stopped at/)).toBeVisible();
    // It does not go on saying Stacking, and the toolbar says the same thing, not the vaguer "no frames".
    await expect(panel.getByText(/Stacking/)).toHaveCount(0);
    const bar = page.getByRole('region', { name: 'What the telescope is doing' });
    await expect(bar.getByRole('button', { name: /Stack stopped/ })).toBeVisible();
    await expect(bar.getByRole('button', { name: /No frames/ })).toHaveCount(0);
    await panel.getByRole('button', { name: /Start imaging/ }).click();
    await expect.poll(() => starts.length).toBe(1);
  });

  test('asks about little storage, then about what looks off, before it starts, and starts only when told to', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setupFullRun(page);
    const starts: unknown[] = [];
    const idle = { running: false, phase: 'idle', message: null, target: null, exposureS: null, startedAt: null, endedAt: null, watch: null };
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => {
      if (r.request().method() === 'POST') {
        starts.push(r.request().postDataJSON());
        return r.fulfill(json(ok({ ...idle, running: true, phase: 'stacking', target: 'M35' })));
      }
      return r.fulfill(json(ok(idle)));
    });
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok(nothingImaging))));
    await page.route('**/api/telescopes/seestar-1/scope/storage-forecast**', r => r.fulfill(json(ok({ freeMb: 3000, mbPerMinute: 100, minutesLeft: 19, basis: 'history', sessions: 3 }))));
    await page.route('**/api/telescopes/seestar-1/control/conditions', r => r.fulfill(json(ok({ cloudCover: 17, humidity: 95, dewMarginC: 0.8, dewRisk: 'likely', windKmh: 5, seeing: 3, units: { temperature: 'celsius', wind: 'kmh' }, moon: { illumination: 14, altitudeDeg: -10, up: false, separationDeg: null, verdict: null } }))));
    // The heater is off and the polar alignment is 2.4 degrees out.
    await page.route('**/api/telescopes/seestar-1/scope/telemetry', r => r.fulfill(json(ok({
      readAt: new Date().toISOString(), device: { name: 'x', model: 'S50 Pro', firmware: '9.75', system: null, focalLengthMm: 250, fNumber: 5, capabilities: [] },
      power: { batteryPercent: 90, charging: false, chargerStatus: 'Discharging', batteryTempC: 13, cpuTempC: 37, overTemp: false }, network: { signalDbm: -59, band: 5 },
      storage: { current: 'emmc', volumes: [{ name: 'emmc', freeMb: 3000, totalMb: 106291, usedPercent: 97 }] }, mount: { armClosed: false, eqMode: true, tracking: true },
      tilt: { x: 0, y: -1, z: 0, angleDeg: 90 }, activity: { working: [] }, solve: null, polar: { totalDeg: 2.4 }, filterWheel: { position: 1, names: ['dark', 'IRCUT', 'LP'], exposureSec: [2, 2, 2] }, clock: { driftSeconds: 1 },
      settings: [{ key: 'heater_enable', value: false }], location: { latitude: null, longitude: null }, pointing: { raHours: 6.15, decDeg: 24.39 }, cameras: { main: {}, wide: {} }, focusers: { main: {} }, events: [],
    }))));
    await page.goto('/control/seestar-1');
    const panel = page.getByRole('region', { name: 'Imaging mission' });
    // Wait for both answers the questions are judged from, so they are asked and not skipped.
    await expect(page.getByText('Good', { exact: true }).or(page.getByText('Excellent', { exact: true })).first()).toBeVisible();
    await expect.poll(async () => (await page.getByRole('button', { name: /Free up space/ }).first().textContent()) ?? '').toContain('19');

    await panel.getByRole('button', { name: /Start imaging/ }).click();
    const storage = page.getByRole('alertdialog', { name: 'Not much room on the telescope' });
    await expect(storage).toBeVisible();
    await expect(storage).toContainText('About 19 minutes of imaging fit on the telescope');
    expect(starts).toHaveLength(0);
    await storage.getByRole('button', { name: 'Start anyway' }).click();

    const check = page.getByRole('alertdialog', { name: 'Before you start' });
    await expect(check).toBeVisible();
    await expect(check).toContainText('Dew is likely and the dew heater is off.');
    await expect(check).toContainText('Polar alignment is off by 2.4°');
    expect(starts).toHaveLength(0);
    await expect(check.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(check).toHaveCount(0);
    expect(starts).toHaveLength(0);
    await panel.getByRole('button', { name: /Start imaging/ }).click();
    await expect(storage.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(storage).toHaveCount(0);
    expect(starts).toHaveLength(0);

    // Asked again, and this time told to go on.
    await panel.getByRole('button', { name: /Start imaging/ }).click();
    await page.getByRole('alertdialog', { name: 'Not much room on the telescope' }).getByRole('button', { name: 'Start anyway' }).click();
    await page.getByRole('alertdialog', { name: 'Before you start' }).getByRole('button', { name: 'Start anyway' }).click();
    await expect.poll(() => starts.length).toBe(1);
  });

  test('a run stopped from the page gives the target picker back when Image something else is pressed', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setupFullRun(page);
    const stopped = { running: false, phase: 'stopped', message: null, target: 'M35', exposureS: 10, startedAt: '2026-11-05T09:00:00Z', endedAt: new Date(Date.now() - 60_000).toISOString(), watch: null };
    const starts: unknown[] = [];
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => {
      if (r.request().method() === 'POST') {
        starts.push(r.request().postDataJSON());
        return r.fulfill(json(ok({ ...stopped, running: true, phase: 'stacking', endedAt: null })));
      }
      return r.fulfill(json(ok(stopped)));
    });
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok(nothingImaging))));
    await page.goto('/control/seestar-1');
    const panel = page.getByRole('region', { name: 'Imaging mission' });
    const search = panel.getByRole('searchbox', { name: 'Search for an object' });
    await expect(panel.getByText('Stopped', { exact: true })).toBeVisible();
    // The picker is still mounted behind the summary, so it keeps the last target; it is only out of reach until the run is dismissed.
    await expect(panel.locator('input[type="search"]')).toBeHidden();

    await panel.getByRole('button', { name: 'Image something else' }).click();
    await expect(search).toBeVisible();
    await expect(panel.getByText('Stopped', { exact: true })).toHaveCount(0);
    // The picker starts the next run rather than only clearing the old one.
    await panel.getByRole('button', { name: /Start imaging/ }).click();
    await expect.poll(() => starts.length).toBe(1);
  });

  test('the tracking switch is on Instruments, not on Operate, and sends the change from there', async ({ page }) => {
    await setup(page, connected);
    const now = new Date().toISOString();
    const telemetry = {
      readAt: now, device: { name: 'x', model: 'S50 Pro', firmware: '9.75', system: null, focalLengthMm: 250, fNumber: 5, capabilities: [] },
      power: { batteryPercent: 90, charging: false, chargerStatus: 'Discharging', batteryTempC: 13, cpuTempC: 37, overTemp: false }, network: { signalDbm: -59, band: 5 },
      storage: { current: 'emmc', volumes: [{ name: 'emmc', freeMb: 41677, totalMb: 106291, usedPercent: 61 }] }, mount: { armClosed: false, eqMode: true, tracking: true },
      tilt: { x: 0, y: -1, z: 0, angleDeg: 90 },
      activity: { working: [], viewMode: null, viewState: null }, solve: null, polar: { totalDeg: 0.85 }, filterWheel: { position: 1, names: ['dark', 'IRCUT', 'LP'], exposureSec: [2, 2, 2] },
      clock: { iso: now, timeZone: 'America/Chicago', driftSeconds: 0 }, settings: [{ key: 'heater_enable', value: true }], location: { latitude: null, longitude: null },
      pointing: { raHours: 6.15, decDeg: 24.39 }, cameras: { main: { gain: 200, temperatureC: 18.5 }, wide: {} }, focusers: { main: {} }, events: [],
    };
    await page.route('**/api/telescopes/seestar-1/scope/telemetry', r => r.fulfill(json(ok(telemetry))));
    let sent: unknown = null;
    await page.route('**/api/telescopes/seestar-1/control/tracking', r => {
      sent = r.request().postDataJSON();
      return r.fulfill(json(ok({ ...connected, mount: { ...connected.mount, tracking: false } })));
    });

    await page.goto('/control/seestar-1');
    await expect(page.getByText('Tracking', { exact: true })).toHaveCount(1);
    await expect(page.getByRole('switch', { name: 'Tracking' })).toHaveCount(0);

    await page.goto('/control/seestar-1?tab=instruments');
    const tracking = page.getByRole('switch', { name: 'Tracking' });
    await expect(tracking).toBeEnabled();
    await expect(tracking).toHaveAttribute('aria-checked', 'true');
    await tracking.click();
    await expect.poll(() => sent).toEqual({ on: false });
  });

  test('an old picture keeps the name of the run that made it, not of what the mount points at now', async ({ page }) => {
    const ended = Date.now() - 2 * 3600_000;
    await setup(page, connected);
    await page.route('**/api/telescopes/seestar-1/live-stack/preview.jpg**', r => r.fulfill({ status: 200, contentType: 'image/png', body: pixel }));
    await page.route('**/api/telescopes/seestar-1/live-stack/status', r => r.fulfill(json(ok({ ...liveStopped, running: true, hasImage: true, version: 3, imageAt: new Date(ended).toISOString() }))));
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({ ...nothingImaging, source: 'position', objectId: 'IC1158', offsetArcmin: 2 }))));
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok({ running: false, phase: 'stopped', message: null, target: 'M33', exposureS: 10, startedAt: new Date(ended - 3600_000).toISOString(), endedAt: new Date(ended).toISOString(), watch: null }))));
    await page.goto('/control/seestar-1');
    const picture = page.locator('section', { has: page.getByRole('heading', { name: 'Live stack' }) });
    await expect(picture.getByRole('img', { name: 'The stack the telescope is building' })).toBeVisible();
    await expect(picture.getByText('M33', { exact: true })).toBeAttached();
    await expect(picture.getByText('IC1158')).toHaveCount(0);
  });

  test('opening the arm does not say the telescope is moving to a target', async ({ page }) => {
    const parked = { ...connected, mount: { ...connected.mount, atPark: true, tracking: false } };
    await setup(page, parked);
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/telescopes/seestar-1/control/unpark', async r => { await held; await r.fulfill(json(ok({ ...connected, mount: { ...connected.mount, slewing: true }, checkedAt: new Date().toISOString() }))); });
    await page.goto('/control/seestar-1');
    await page.getByRole('button', { name: 'Open arm' }).first().click();
    release();
    await expect(page.getByText('Slewing the telescope')).toBeVisible();
    await expect(page.getByText('Opening the arm').first()).toBeVisible();
    await expect(page.getByText('Moving to')).toHaveCount(0);
  });

  test('says it is stopping until the telescope confirms, and then no card goes on imaging', async ({ page }) => {
    await setup(page, connected);
    let stopped = false;
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const imagingNow = { ...nothingImaging, imaging: true, source: 'share', objectId: 'M106', targetName: 'M106', session: { frames: 9, integrationS: 90, exposureS: 10, filter: 'IRCUT', lastFrameAt: new Date().toISOString(), secondsSinceLastFrame: 5 } };
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok(stopped ? nothingImaging : imagingNow))));
    await page.route('**/api/telescopes/seestar-1/control/abort', async r => { await held; stopped = true; await r.fulfill(json(ok(connected))); });
    await page.goto('/control/seestar-1');
    await expect(page.getByText('Capturing', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Stop all', exact: true }).click();
    await expect(page.getByText('Stopping...', { exact: true })).toBeVisible();
    release();
    // Well inside the 15 s the target is otherwise asked at.
    await expect(page.getByText('Capturing', { exact: true })).toHaveCount(0, { timeout: 4000 });
    await expect(page.getByText('Stopping...', { exact: true })).toHaveCount(0);
  });

  test('says on the picture that the telescope is parked, so a dark frame is not mistaken for the sky', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setup(page, { ...connected, mount: { ...connected.mount, atPark: true, tracking: false } });
    await page.goto('/control/seestar-1');
    await expect(page.getByRole('status').filter({ hasText: 'The telescope is parked' })).toBeVisible();
  });

  test('the target form is whole, with Start imaging on screen and nothing scrolling inside the card, on a laptop', async ({ page }) => {
    await setupFullRun(page);
    const stale = { running: false, phase: 'stopped', message: null, target: 'M35', exposureS: 10, startedAt: '2026-11-05T09:00:00Z', endedAt: new Date(Date.now() - 6 * 3600_000).toISOString(), watch: null };
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok(stale))));
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok(nothingImaging))));
    await page.setViewportSize({ width: 1470, height: 830 });
    await page.goto('/control/seestar-1');
    await page.evaluate(() => document.fonts.ready);
    const panel = page.getByRole('region', { name: 'Imaging mission' });
    await expect(panel.getByRole('searchbox', { name: 'Search for an object' })).toBeVisible();
    const start = panel.getByRole('button', { name: /Start imaging/ });
    for (const [width, height] of [[1470, 830], [1366, 768], [1280, 720]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(150);
      // The card's own scroller never has anything to scroll, and the button that starts the run is fully on screen.
      await expect.poll(() => panel.evaluate(el => [...el.querySelectorAll<HTMLElement>('*')].filter(e => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).length), { message: `the form scrolls at ${width}x${height}` }).toBe(0);
      await expect.poll(async () => { const box = await start.boundingBox(); return box ? Math.round(box.y + box.height) : null; }, { message: `Start imaging is cut off at ${width}x${height}` }).toBeLessThanOrEqual(height);
    }
  });

  test('a run the person just stopped, after dawn, is summed up without a false alarm', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setupFullRun(page);
    const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const watch = { checkedAt: ago(1), offsetArcmin: 3, moved: false, dropping: true, stackEnded: false, trackingRestored: false, droppedFrames: 30, stackedFrames: 145 };
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok({
      running: false, phase: 'stopped', message: null, target: 'NGC4631', exposureS: 30, startedAt: ago(105), endedAt: ago(1), watch, stack: { stacked: 145, dropped: 30 } }))));
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok(nothingImaging))));
    const frames = Array.from({ length: 40 }, (_, i) => ({ name: `f${i}.fit`, at: ago(105 - i * 2.5), starCount: i < 28 ? 400 : Math.max(0, 400 - (i - 27) * 45), fwhm: i < 36 ? 1.9 : null, elongation: 1.2, grade: i < 28 ? 'good' : 'bad', flags: [] }));
    await page.route('**/api/telescopes/seestar-1/control/health', r => r.fulfill(json(ok({
      target: 'NGC4631', frames, pending: 0, error: null,
      assessment: { status: 'poor', reasons: [{ code: 'noStars' }], baseline: { fwhm: 1.9, stars: 400 }, recent: null },
      run: { status: 'good', reasons: [], baseline: { fwhm: 1.9, stars: 400 }, dawnAt: ago(35) } }))));
    await page.route('**/api/telescopes/seestar-1/control/conditions', r => r.fulfill(json(ok({
      cloudCover: 0, humidity: 80, dewMarginC: 2.5, dewRisk: 'possible', windKmh: 10, seeing: 3, units: { temperature: 'fahrenheit', wind: 'mph' },
      moon: { illumination: 97, altitudeDeg: -5, up: false, separationDeg: null, verdict: null }, darkEnd: ago(65), timezone: null }))));
    await page.goto('/control/seestar-1');
    const mission = page.getByRole('region', { name: 'Imaging mission' });
    await expect(mission.getByText('Stopped', { exact: true })).toBeVisible();
    await expect(mission.getByText('145 / 30')).toBeVisible();
    await expect(mission.getByRole('alert')).toHaveCount(0);
    await expect(page.getByText(/The stars faded as dawn came/)).toBeVisible();
    await expect(page.getByText('Looking good')).toBeVisible();
    await expect(page.getByText('Dark ended', { exact: true })).toBeVisible();
  });

  test('a run that stopped hours ago does not hold the target picker hostage', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setupFullRun(page);
    const stale = { running: false, phase: 'stopped', message: null, target: 'M35', exposureS: 10, startedAt: '2026-11-05T09:00:00Z', endedAt: new Date(Date.now() - 6 * 3600_000).toISOString(), watch: null };
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok(stale))));
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok(nothingImaging))));
    await page.goto('/control/seestar-1');
    const panel = page.getByRole('region', { name: 'Imaging mission' });
    await expect(panel.getByRole('searchbox', { name: 'Search for an object' })).toBeVisible();
    await expect(panel.getByText('Stopped', { exact: true })).toHaveCount(0);
  });

  test('during a run the sky and the target\'s night sit under the mount, the right side has no second target list, and what does not fit is left out', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await setupFullRun(page);
    const start = Date.now() - 2 * 3600_000;
    const curve = Array.from({ length: 41 }, (_, i) => ({ time: new Date(start + i * 15 * 60_000).toISOString(), alt: 70 - Math.abs(i - 10) * 3.5, az: 100 }));
    await page.route('**/api/planner/curve/**', r => r.fulfill(json(ok({ entry: {}, curve, nightStart: curve[0].time, nightEnd: curve[40].time }))));
    const at = new Date(Date.now() + 3600_000).toISOString();
    const target = (id: string, name: string, alt: number) => ({ id, ngcName: id, name, type: 'Galaxy', typeCode: 'G', constellation: 'Taurus', magnitude: 8, majorAxisArcmin: 20, ra: 3.79, dec: 24.1, commonNames: [name], altNow: alt, azNow: 120, maxAlt: 80, maxAltTime: at, risesAt: at, setsAt: at, isInWishlist: false, isAlreadyImaged: false, libraryObjectId: null, tonightRank: 0.8 });
    await page.route('**/api/planner/tonight**', r => r.fulfill(json(ok({ locationSet: true, observerTimezone: 'America/Chicago', totalVisible: 1, nightStart: at, nightEnd: at, sunset: at, sunrise: at, moonIllumination: 15, moonPhase: 'Waxing', targets: [target('M45', 'Pleiades', 70)] }))));
    await page.route('**/api/sites/active', r => r.fulfill(json(ok({ id: 'home', name: 'Home', latitude: 41.6, longitude: -93.6, timezone: 'America/Chicago', minAlt: 20, horizonProfile: [] }))));
    const hourly = Array.from({ length: 12 }, (_, i) => ({ time: new Date(start + (2 + i) * 3600_000).toISOString(), cloudCover: 10 + i * 6 }));
    await page.route('**/api/forecast?**', r => r.fulfill(json(ok({ location: { lat: 41.6, lon: -93.6 }, timezone: 'America/Chicago', hourly, tonight: {}, nightRatings: [], sources: { weather: null, seeing: null } }))));
    await page.goto('/control/seestar-1');
    const tonight = page.getByRole('region', { name: 'M35 tonight' });
    await expect(tonight.getByRole('img', { name: /height through the night/ })).toBeVisible();
    await expect(tonight.getByText('Too low')).toBeVisible();
    // The sky card leads with the sky now, then the hourly cloud.
    const sky = page.getByRole('region', { name: 'Weather', exact: true });
    await expect(sky.getByRole('region', { name: 'Sky now' })).toBeVisible();
    await expect(sky.getByRole('list', { name: 'Cloud cover by hour' })).toBeVisible();
    // Best now is a tab of the mission card, so the list is not repeated under it.
    await expect(page.getByRole('region', { name: 'Other good targets now' })).toHaveCount(0);
    // The live controls come first in the middle and never move; the sky follows the mount, then the target's night.
    const [session, mountBox, skyBox, nightBox, mission] = [await page.getByRole('region', { name: 'Session', exact: true }).boundingBox(), await page.getByRole('heading', { name: 'Mount' }).boundingBox(), await sky.boundingBox(), await tonight.boundingBox(), await page.getByRole('region', { name: 'Imaging mission' }).boundingBox()];
    expect(mountBox!.y).toBeGreaterThan(session!.y);
    expect(skyBox!.y).toBeGreaterThan(mountBox!.y);
    expect(nightBox!.y).toBeGreaterThan(skyBox!.y);
    expect(skyBox!.x).toBeLessThan(mission!.x);

    // A MacBook Air window: the middle column leaves out what does not fit rather than scrolling.
    await page.setViewportSize({ width: 1470, height: 830 });
    await expect.poll(() => page.evaluate(() => {
      const column = document.querySelector<HTMLElement>('[data-fit]')?.parentElement;
      return column ? column.scrollHeight - column.clientHeight : null;
    })).toBeLessThanOrEqual(1);
    await expect(page.getByRole('heading', { name: 'Mount' })).toBeVisible();

    // On a small laptop the extras give way, and nothing scrolls.
    await page.setViewportSize({ width: 1280, height: 720 });
    // The list is left out when it does not fit, and the right column never scrolls either way.
    await expect.poll(() => page.getByRole('region', { name: 'Imaging mission' }).evaluate(el => {
      let column = el.parentElement;
      while (column && getComputedStyle(column).overflowY !== 'auto') column = column.parentElement;
      return column ? column.scrollHeight - column.clientHeight : 0;
    })).toBeLessThanOrEqual(1);
    // The middle shows the night cards only as far as they fit.
    await expect.poll(() => page.evaluate(() => {
      const column = document.querySelector<HTMLElement>('[data-fit]')?.parentElement;
      return column ? column.scrollHeight - column.clientHeight : null;
    })).toBeLessThanOrEqual(1);
    // The sky now is a live reading and outranks the target's curve, so on a short laptop it is the one that stays.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(sky.getByRole('region', { name: 'Sky now' })).toBeVisible();
    // The page-scroll guarantee is pinned by the layout test above; this one is about placement. At 720 the extras give way.
  });

  test('the telescope and sky readings are one card under the mount, and readiness opens from it', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setupFullRun(page);
    await page.goto('/control/seestar-1');
    const gauges = page.getByRole('region', { name: 'Telescope gauges' });
    await expect(gauges.getByText('90%')).toBeVisible();
    const [mount, status] = [await page.getByRole('heading', { name: 'Mount' }).boundingBox(), await gauges.boundingBox()];
    expect(status!.y).toBeGreaterThan(mount!.y);
    await expect(page.getByRole('heading', { name: 'Readiness' })).toHaveCount(0);
    await gauges.getByRole('button', { name: /Readiness/ }).click();
    await expect(page.getByRole('heading', { name: 'Readiness' })).toBeVisible();
  });

  test('shows what the telescope is imaging, with its frames tonight, in the session card', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({
      imaging: true, source: 'share', objectId: 'NGC925', targetName: 'NGC 925',
      session: { frames: 80, integrationS: 2400, exposureS: 30, filter: 'IRCUT', lastFrameAt: '2026-10-29T01:39:53Z', secondsSinceLastFrame: 33 },
      offsetArcmin: 1.2,
    }))));
    await page.route('**/api/catalog/NGC925/info', r => r.fulfill(json(ok(ngc925Info))));
    await page.route('**/api/catalog/NGC925/image', r => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') }));
    await page.goto('/control/seestar-1');
    const card = page.getByRole('region', { name: 'Session', exact: true });
    await expect(card.getByText('Imaging now')).toBeVisible();
    await expect(card.getByRole('heading', { name: 'NGC 925' })).toBeVisible();
    await expect(card.getByText('Barred Spiral Galaxy')).toBeVisible();
    await expect(card.getByText('Frames tonight')).toBeVisible();
    await expect(card.getByText('80', { exact: true })).toBeVisible();
    await expect(card.getByText('40m', { exact: true })).toBeVisible();
    await expect(card.getByText('30 s', { exact: true })).toBeVisible();
    await expect(card.getByText('1.2′ off target').first()).toBeVisible();
    // The full sentence, naming what it is measured from, is the tooltip.
    await card.getByText('1.2′ off target').first().hover();
    await expect(page.getByRole('tooltip').filter({ hasText: /1\.2′ from NGC 925/ })).toBeVisible();
  });

  test('marks an object it only guessed from the mount position as pointing, not imaging', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({
      imaging: false, source: 'position', objectId: 'M42', targetName: null, session: null, offsetArcmin: 0.4,
    }))));
    await page.route('**/api/catalog/M42/info', r => r.fulfill(json(ok({ ...ngc925Info, name: 'Orion Nebula', type: 'Emission Nebula', constellation: 'Orion', imageUrl: '' }))));
    await page.goto('/control/seestar-1');
    await expect(page.getByText('Pointing at')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Orion Nebula' })).toBeVisible();
    await expect(page.getByText('Imaging now')).toHaveCount(0);
    await expect(page.getByText('Frames tonight')).toHaveCount(0);
  });

  test('shows no target card when the telescope is neither imaging nor pointing at anything known', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    await expect(page.getByRole('heading', { name: 'Mount' })).toBeVisible();
    await expect(page.getByText('Imaging now')).toHaveCount(0);
    await expect(page.getByText('Pointing at')).toHaveCount(0);
  });

  test('starts showing the telescope\'s picture by itself when the page opens', async ({ page }) => {
    await setup(page, connected);
    const watches: number[] = [];
    await page.route('**/api/telescopes/seestar-1/live-stack/watch', async r => {
      watches.push(Date.now());
      await r.fulfill(json(ok({ ...liveStopped, running: true })));
    });
    await page.goto('/control/seestar-1');
    await expect.poll(() => watches.length).toBe(1);
    // Pausing the picture does not pause the telescope, so there is no button for it.
    await expect(page.getByRole('button', { name: 'Pause' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toHaveCount(0);
  });

  test('clears a pause left on the server, since the page has no button to resume it', async ({ page }) => {
    await setup(page, connected);
    const watches: number[] = [];
    const starts: number[] = [];
    await page.route('**/api/telescopes/seestar-1/live-stack/status', r => r.fulfill(json(ok({ ...liveStopped, paused: true }))));
    await page.route('**/api/telescopes/seestar-1/live-stack/watch', async r => { watches.push(1); await r.fulfill(json(ok({ ...liveStopped, paused: true }))); });
    await page.route('**/api/telescopes/seestar-1/live-stack/start', async r => { starts.push(1); await r.fulfill(json(ok({ ...liveStopped, running: true }))); });
    await page.goto('/control/seestar-1');
    await expect.poll(() => starts.length).toBe(1);
    expect(watches).toHaveLength(0);
    await expect(page.getByRole('button', { name: 'Resume' })).toHaveCount(0);
  });

  test('the banner says the telescope is capturing; the session card names the target', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({
      imaging: true, source: 'share', objectId: 'NGC925', targetName: 'NGC 925',
      session: { frames: 80, integrationS: 2400, exposureS: 30, filter: 'IRCUT', lastFrameAt: '2026-10-29T01:39:53Z', secondsSinceLastFrame: 33 },
      offsetArcmin: 1.2,
    }))));
    await page.route('**/api/catalog/NGC925/info', r => r.fulfill(json(ok(ngc925Info))));
    await page.goto('/control/seestar-1');
    const hero = page.getByRole('region', { name: 'What the telescope is doing' });
    await expect(hero.getByText('Capturing', { exact: true })).toBeVisible();
    await expect(hero.getByText('NGC 925')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /NGC 925/ }).first()).toBeVisible();
    // The figures are in the session card, not repeated here.
    await expect(hero.getByText('Frames tonight')).toHaveCount(0);
  });

  test('tracking is said once, in the Mount card; the banner names slewing during a move', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    const hero = page.getByRole('region', { name: 'What the telescope is doing' });
    // Plain tracking is the Mount card's own chip. The banner used to say it too, so it was on screen twice.
    await expect(hero.getByText('Tracking', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Tracking', { exact: true })).toHaveCount(1);
    await page.unroute('**/api/telescopes/seestar-1/control/status');
    await page.route('**/api/telescopes/seestar-1/control/status', r => r.fulfill(json(ok({ ...connected, mount: { ...connected.mount, slewing: true } }))));
    await expect(hero.getByText('Slewing', { exact: true })).toBeVisible({ timeout: 8000 });
  });

  test('shows the sky now: cloud, dew, wind, seeing and the Moon\'s distance from the target', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/telescopes/seestar-1/control/conditions', r => r.fulfill(json(ok(clearSky))));
    await page.goto('/control/seestar-1');
    const strip = page.getByRole('region', { name: 'Sky now' });
    await expect(strip.getByText('5%', { exact: true })).toBeVisible();
    await expect(strip.getByText('None', { exact: true })).toBeVisible();
    // 8.5 C above the dew point is 15.3 F in the unit the person chose.
    await expect(strip.getByText(/15\.3°F above dew point, 57% humidity/)).toBeVisible();
    await expect(strip.getByText('4 mph')).toBeVisible();
    await expect(strip.getByText('Poor', { exact: true })).toBeVisible();
    await expect(strip.getByText('89% lit, 16° up')).toBeVisible();
    await expect(strip.getByText('30° from the target. Too close.')).toBeVisible();
  });

  test('shows no sky strip when there is no forecast for the site', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    await expect(page.getByRole('heading', { name: 'Mount' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Sky now' })).toHaveCount(0);
  });

  test('says when the focus looks like it has drifted, and charts the night', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/telescopes/seestar-1/control/health', r => r.fulfill(json(ok({
      target: 'NGC 925', frames: healthFrames(14, 2.9), pending: 0, error: null,
      assessment: { status: 'watch', reasons: [{ code: 'focus', percentSofter: 33 }], baseline: { fwhm: 2.1, stars: 900 }, recent: { fwhm: 2.8, stars: 900 } },
    }))));
    await page.goto('/control/seestar-1');
    await expect(page.getByRole('heading', { name: 'How NGC 925 went' })).toBeVisible();
    await expect(page.getByText('Watch', { exact: true })).toBeVisible();
    await expect(page.getByText('Stars are 33% larger than at the start of the night')).toBeVisible();
    await expect(page.getByText('consider refocusing')).toBeVisible();
    await expect(page.getByRole('img', { name: /Star size: 2\.\d px/ })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Stars: 900' })).toBeVisible();
  });

  test('keeps the health of a stopped session while the telescope stays on that target, and drops it once it moves', async ({ page }) => {
    await setup(page, connected);
    const health = {
      target: 'NGC 925', frames: healthFrames(14, 2.2), pending: 0, error: null,
      assessment: { status: 'good', reasons: [], baseline: { fwhm: 2.1, stars: 900 }, recent: { fwhm: 2.2, stars: 900 } },
    };
    await page.route('**/api/telescopes/seestar-1/control/health', r => r.fulfill(json(ok(health))));
    const pointing = (objectId: string) => page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({ ...nothingImaging, source: 'position', objectId, offsetArcmin: 2 }))));
    await pointing('NGC925');
    await page.goto('/control/seestar-1');
    await expect(page.getByRole('heading', { name: 'How NGC 925 went' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Session health' })).toHaveCount(0);
    await pointing('M42');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Mount' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'How NGC 925 went' })).toHaveCount(0);
  });

  test('says cloud, not focus, when the stars thin out', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/telescopes/seestar-1/control/health', r => r.fulfill(json(ok({
      target: 'NGC 925', frames: healthFrames(12, 2.6, 400), pending: 3, error: null,
      assessment: { status: 'poor', reasons: [{ code: 'clouds', percentFewer: 55 }], baseline: { fwhm: 2.1, stars: 900 }, recent: { fwhm: 2.6, stars: 400 } },
    }))));
    await page.goto('/control/seestar-1');
    await expect(page.getByText('Poor', { exact: true })).toBeVisible();
    await expect(page.getByText('55% fewer stars')).toBeVisible();
    await expect(page.getByText('3 more to measure.')).toBeVisible();
    await expect(page.getByText('consider refocusing')).toHaveCount(0);
  });

  test('shows no health panel until there are frames to measure', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    await expect(page.getByRole('heading', { name: 'Mount' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Session health' })).toHaveCount(0);
  });

  test('warns when a capture has stopped, and says nothing when frames are arriving', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    await expect(page.getByRole('heading', { name: 'Mount' })).toBeVisible();
    await expect(page.getByText(/No new frame for/)).toHaveCount(0);

    await page.route('**/api/telescopes/seestar-1/control/target', r => r.fulfill(json(ok({ ...nothingImaging, stalled: { sinceS: 420 } }))));
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('No new frame for 7 minutes');
    await expect(page.getByRole('alert')).toContainText('lost tracking');
  });






  test('shows a plan the telescope runs by itself and stops it', async ({ page }) => {
    await setup(page, connected);
    let running = true;
    const stops: string[] = [];
    await page.route('**/api/plan-runs/telescope-plan/seestar-1', r => r.fulfill(json(ok(running ? { state: 'working', plan: { list: [] }, view: { name: 'Plan', date: '2026.11.08', autofocus: false, goHomeWhenDone: true, currentIndex: 1, targets: [
      { index: 0, name: 'M45', objectId: 'M45', status: 'done', firmwareState: 'complete', lightPollutionFilter: false, startMinute: 1330, durationMinutes: 230, stackedFrames: 836, integrationSeconds: 8360, altitudeNow: 53.7, rising: false },
      { index: 1, name: 'M31', objectId: 'M31', status: 'now', firmwareState: 'working', lightPollutionFilter: true, startMinute: 1560, durationMinutes: 170, stackedFrames: null, integrationSeconds: null, altitudeNow: 41.5, rising: false },
      { index: 2, name: 'M33', objectId: 'M33', status: 'next', firmwareState: 'idle', lightPollutionFilter: false, startMinute: 1730, durationMinutes: 60, stackedFrames: null, integrationSeconds: null, altitudeNow: 12.2, rising: true },
    ] } } : null))));
    await page.route('**/api/plan-runs/telescope-plan/seestar-1/stop', async r => { stops.push(r.request().method()); running = false; await r.fulfill(json(ok({ stopped: true }))); });
    await page.goto('/control/seestar-1');
    const panel = page.getByRole('region', { name: 'Imaging mission' });
    // The card opens on the plan while the telescope runs one; no tab has to be picked.
    await expect(panel.getByText('Plan on the telescope')).toBeVisible();
    const rows = panel.getByRole('listitem');
    await expect(rows.nth(0)).toContainText('Done');
    await expect(rows.nth(0)).toContainText('836 frames');
    await expect(rows.nth(1)).toContainText('Imaging now');
    await expect(rows.nth(1)).toContainText('2:00 AM to 4:50 AM');
    await expect(rows.nth(1)).toContainText('42° and setting');
    await expect(rows.nth(1)).toContainText('LP filter');
    await expect(rows.nth(2)).toContainText('Up next');
    await expect(rows.nth(2)).toContainText('12° and rising');
    await panel.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect.poll(() => stops.length).toBe(1);
    // With the plan gone the card goes back to the target form, since no tab was picked by hand.
    await expect(panel.getByRole('searchbox')).toBeVisible();
  });

  test('says why Autofocus did not start', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/telescopes/seestar-1/control/autofocus', async r => {
      if (r.request().method() === 'POST') await r.fulfill(json({ ok: false, error: { code: 'NO_VIEW', message: 'The telescope can only focus while its live view is running.' } }, 409));
      else await r.fulfill(json(ok(null)));
    });
    await page.goto('/control/seestar-1');
    // Focus lives in the rail's Focus tool, which opens over the foot of the picture.
    await page.getByRole('toolbar', { name: 'Manual controls' }).getByRole('button', { name: 'Focus' }).click();
    await page.getByRole('dialog', { name: 'Focus' }).getByRole('button', { name: 'Autofocus' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'live view is running' })).toBeVisible();
  });







  test('autofocus: starts, shows progress and the result with the sizes before and after', async ({ page }) => {
    await setup(page, connected);
    let started = 0;
    const base = { running: true, phase: 'running', outcome: null, samples: [{ position: 996, fwhm: 5.1, stars: 30 }], startPosition: null, finalPosition: null, fwhmBefore: null, fwhmAfter: null, durationS: null, startedAt: '2026-10-29T02:00:00Z', message: null };
    await page.route('**/api/telescopes/seestar-1/control/autofocus', async r => {
      if (r.request().method() === 'POST') { started++; await r.fulfill(json(ok(base))); } else { await r.fulfill(json(ok(started ? base : null))); }
    });
    await page.goto('/control/seestar-1');
    await page.getByRole('button', { name: 'Focus', exact: true }).click();
    const focus = page.getByRole('dialog', { name: 'Focus' });
    await focus.getByRole('button', { name: 'Autofocus' }).click();
    await expect.poll(() => started).toBe(1);
    await expect(focus.getByText('Sampling focus, 1 so far.')).toBeVisible();
    await expect(focus.getByRole('button', { name: 'Stop' })).toBeVisible();

    await page.route('**/api/telescopes/seestar-1/control/autofocus', r => r.fulfill(json(ok({
      ...base, running: false, phase: 'done', outcome: 'focused', startPosition: 996, finalPosition: 1448, fwhmBefore: 5.1, fwhmAfter: 2.4, durationS: 48,
      samples: [{ position: 996, fwhm: 5.1, stars: 30 }, { position: 1380, fwhm: 2.9, stars: 38 }, { position: 1448, fwhm: 2.4, stars: 41 }],
    }))));
    await page.reload();
    await page.getByRole('button', { name: 'Focus', exact: true }).click();
    await expect(focus.getByText('Star size 5.1 to 2.4 px. Focus 996 to 1448 in 48 s.')).toBeVisible();
    await expect(focus.getByRole('img', { name: 'Star size at each focus position tried' })).toBeVisible();
  });


  test('offers only the exposures the Seestar stacks, even with expert mode on', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    const panel = page.getByRole('region', { name: 'Imaging mission' });
    await expect(panel.getByRole('button', { name: '10 s', exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: '2 s', exact: true })).toHaveCount(0);

    const now = new Date().toISOString();
    await page.route('**/api/telescopes/seestar-1/scope/telemetry', r => r.fulfill(json(ok({
      readAt: now, device: { name: 'x', model: 'S50 Pro', firmware: '9.75', system: null, focalLengthMm: 250, fNumber: 5, capabilities: [] },
      power: { batteryPercent: 90, charging: false, chargerStatus: 'Discharging', batteryTempC: 13, cpuTempC: 37, overTemp: false }, network: { signalDbm: -59, band: 5 },
      storage: { current: 'emmc', volumes: [{ name: 'emmc', freeMb: 41677, totalMb: 106291, usedPercent: 61 }] }, mount: { armClosed: false, eqMode: true, tracking: true },
      tilt: { x: 0, y: -1, z: 0, angleDeg: 90 }, activity: { working: [] }, solve: null, polar: null,
      filterWheel: { position: 1, names: ['dark', 'IRCUT', 'LP'], exposureSec: [2, 2, 2] }, clock: { driftSeconds: 1 },
      settings: [{ key: 'expert_mode', value: true }], location: { latitude: null, longitude: null }, pointing: { raHours: 6.15, decDeg: 24.39 },
      cameras: { main: null, wide: null }, focusers: { main: null, wide: null }, events: [],
    }))));
    await page.reload();
    await expect(panel.getByRole('button', { name: '10 s', exact: true })).toBeVisible();
    for (const seconds of ['2 s', '5 s']) await expect(panel.getByRole('button', { name: seconds, exact: true })).toHaveCount(0);
    for (const seconds of ['20 s', '30 s', '60 s']) await expect(panel.getByRole('button', { name: seconds, exact: true })).toBeVisible();
  });

  test('will not start a Sun run until the solar filter is confirmed', async ({ page }) => {
    await setup(page, connected);
    await page.route('**/api/explore/search**', r => r.fulfill(json(ok({ results: [], total: 0, constellation: null, locationSet: true }))));
    await page.route('**/api/telescopes/seestar-1/control/solar-system**', r => r.fulfill(json(ok({
      results: [{ id: 'sun', name: 'Sun', kind: 'sun', ra: 14.9, dec: -16.5, altitudeDeg: 30, azimuthDeg: 200, magnitude: -26.7 }],
      locationSet: true,
    }))));
    await page.goto('/control/seestar-1');
    const panel = page.getByRole('region', { name: 'Imaging mission' });
    // The Sun is found by searching for it; there is no row of buttons for it.
    await expect(panel.getByRole('button', { name: 'Sun', exact: true })).toHaveCount(0);
    await page.getByLabel('Search for an object').fill('sun');
    await page.getByRole('listitem').getByRole('button', { name: /Sun/ }).click();
    const start = panel.getByRole('button', { name: 'Image Sun' });
    await expect(start).toBeDisabled();
    await panel.getByLabel('I have fitted the solar filter over the telescope.').check();
    await expect(start).toBeEnabled();
  });

  test('the exposure is on show before a run, locked during it, and the stack is not reported as a problem', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    const panel = page.getByRole('region', { name: 'Imaging mission' });
    for (const label of ['10 s', '20 s', '30 s', '60 s']) await expect(panel.getByRole('button', { name: label, exact: true })).toBeVisible();

    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok({
      running: true, phase: 'stacking', message: null, target: 'M35', exposureS: 20, startedAt: '2026-11-05T10:00:00Z', endedAt: null, watch: null,
    }))));
    await page.reload();
    // The session card and the bar name the target; the run card just says it is stacking.
    await expect(panel.getByText('Stacking', { exact: true })).toBeVisible();
    await expect(panel.getByText('20 s', { exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: '20 s', exact: true })).toHaveCount(0);
    await expect(panel.getByRole('searchbox')).toBeHidden();
    // Autofocus would fight the stack, so the Focus tool says so instead of offering it.
    await page.getByRole('toolbar', { name: 'Manual controls' }).getByRole('button', { name: 'Focus' }).click();
    const focus = page.getByRole('dialog', { name: 'Focus' });
    await expect(focus.getByText('Autofocus is off while a run is stacking.')).toBeVisible();
    await expect(focus.getByRole('button', { name: 'Autofocus' })).toHaveCount(0);
  });



  test('writes the run on the foot of the enlarged picture', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 830 });
    await setupFullRun(page);
    await page.route('**/api/telescopes/seestar-1/control/native/imaging', r => r.fulfill(json(ok({
      running: true, phase: 'stacking', message: null, target: 'NGC925', exposureS: 10, startedAt: new Date(Date.now() - 60_000).toISOString(), endedAt: null, watch: null, stack: { stacked: 28, dropped: 1 },
    }))));
    await page.goto('/control/seestar-1');
    await page.getByRole('button', { name: 'Enlarge picture' }).click();
    const dialog = page.getByRole('dialog', { name: 'Live picture, enlarged' });
    const stats = dialog.getByRole('status');
    // The state is the dot on the target's name above the figures.
    await expect(dialog.getByRole('img', { name: 'Imaging now' })).toBeVisible();
    await expect(stats.getByText('Frames stacked')).toBeVisible();
    await expect(stats.locator('dd').first()).toContainText('28');
    await expect(stats.getByText('1 dropped')).toBeVisible();
    await expect(stats.getByText('Integration')).toBeVisible();
    await expect(stats.getByText('10 s', { exact: true })).toBeVisible();
    await expect(stats.getByText('Exposure')).toBeVisible();
    await expect(stats.getByText('Star size')).toBeVisible();
  });

  test('the Sky tab explains the sky view once, then launches it; the top bar has no Sky button', async ({ page }) => {
    await setup(page, connected);
    await page.goto('/control/seestar-1');
    await expect(page.getByRole('button', { name: 'Stop all', exact: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Garden Seestar' }).getByRole('button', { name: 'Sky' })).toHaveCount(0);
    const panel = page.getByRole('region', { name: 'Imaging mission' });
    // Four short tab names so they fit the column. No tooltip: it only said the name again, over the list's filters.
    const tabs = panel.getByRole('group', { name: 'Mode' });
    await expect(tabs.getByRole('button')).toHaveText(['Target', 'Best now', 'Sky', 'Plan']);
    await tabs.getByRole('button', { name: 'Best now' }).hover();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Sky', exact: true }).click();
    await expect(panel.getByText(/downloads it from Stellarium/)).toBeVisible();
    await expect(panel.getByRole('link', { name: /Powered by Stellarium Web/ })).toHaveAttribute('href', 'https://stellarium-web.org');
    await expect(panel.getByRole('button', { name: 'Launch sky view' })).toHaveCount(0);
    await panel.getByRole('button', { name: 'Got it' }).click();
    await expect(panel.getByRole('button', { name: 'Launch sky view' })).toBeVisible();
    await expect(panel.getByText(/downloads it from Stellarium/)).toHaveCount(0);
    // It is remembered: after a reload the tab is one button, and the notice is a click away.
    await page.reload();
    await panel.getByRole('button', { name: 'Sky', exact: true }).click();
    await expect(panel.getByText(/downloads it from Stellarium/)).toHaveCount(0);
    await panel.getByRole('button', { name: 'How this works' }).click();
    await expect(panel.getByText(/downloads it from Stellarium/)).toBeVisible();
    await panel.getByRole('button', { name: 'Launch sky view' }).click();
    await expect(page.getByRole('dialog', { name: 'Browse the sky' })).toBeVisible();
  });
});

test.describe('finished sessions on the control page', () => {
  const now = Date.now();
  const finished = {
    id: '6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f', telescopeId: 'seestar-1', night: '2026-11-13',
    startedAt: new Date(now - 3 * 3_600_000).toISOString(), endedAt: new Date(now - 3_600_000).toISOString(),
    reason: 'capture', target: 'M 81', samples: 400, durationS: 7200, startBattery: 95, endBattery: 60, minBattery: 60, maxCpuTempC: 48,
    minSignalDbm: -62, minFreeMb: 50000, latitude: null, longitude: null, siteName: null, polarTotalDeg: null, polarAzimuthDeg: null,
    polarAltitudeDeg: null, polarAt: null, exposureS: 30, framesStacked: 214, framesDropped: 2, picture: null,
    health: { status: 'good', reasons: [], frameCount: 120, medianFwhm: 1.8, medianStars: 573, medianElongation: 1.1 }, healthFrames: [],
    objectId: 'M81', inLibrary: false, pictureUrl: null,
  };

  test('shows a finished session, opens its details, and syncs its object with sub-frames when asked', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1100 });
    await setup(page, connected);
    let inLibrary = false;
    let posted: unknown = null;
    let statusCalls = 0;
    await page.route('**/api/telescopes/seestar-1/scope/log', r => r.fulfill(json(ok({
      recording: { recording: false, manual: false, sessionId: null, reason: null }, keepDays: 365, syncsSubFrames: false,
      sessions: [{ ...finished, inLibrary }],
    }))));
    await page.route(`**/api/telescopes/seestar-1/scope/log/${finished.id}`, r => r.fulfill(json(ok({ session: finished, samples: [], targets: [], events: [] }))));
    await page.route(`**/api/telescopes/seestar-1/scope/log/${finished.id}/sync`, async r => {
      posted = r.request().postDataJSON();
      statusCalls = 0;
      await r.fulfill(json(ok({ started: true, objectId: 'M81' })));
    });
    await page.route('**/api/library/import/status', r => {
      statusCalls++;
      // Running for the first look after the sync starts, then done, with the object now in the library.
      const running = posted !== null && statusCalls <= 1;
      if (posted !== null && !running) inLibrary = true;
      return r.fulfill(json(ok({ running, currentObject: running ? 'M81' : null, filesDone: 3, filesTotal: 10, telescopeId: 'seestar-1' })));
    });

    await page.goto('/control/seestar-1');
    // Operate keeps one line about the last session and the way to the History tab, not the list.
    await expect(page.getByText(/Last session: M 81/)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Finished sessions' })).toHaveCount(0);
    await page.getByRole('button', { name: 'View history' }).click();
    await expect(page).toHaveURL(/tab=history/);
    await expect(page.getByRole('tab', { name: 'History' })).toHaveAttribute('aria-selected', 'true');
    const card = page.getByRole('list', { name: 'Finished sessions' });
    await expect(card.getByText('M 81')).toBeVisible();
    // A session the library does not have offers Sync on its own row.
    await expect(card.getByRole('button', { name: 'Sync M 81 to library' })).toBeVisible();
    await card.getByRole('button').first().click();

    const dialog = page.getByRole('dialog', { name: 'M 81' });
    await expect(dialog.getByText('214 / 2')).toBeVisible();
    await expect(dialog.getByText('1.8 px')).toBeVisible();
    const box = dialog.getByRole('checkbox', { name: 'Include sub-frames' });
    await expect(box).not.toBeChecked();
    await box.check();
    await dialog.getByRole('button', { name: 'Sync M81 to library' }).click();
    await expect.poll(() => posted).toEqual({ includeSubFrames: true });
    await expect(dialog.getByRole('link', { name: 'Open in library' })).toBeVisible({ timeout: 10_000 });
    // In the library, the row says so to a screen reader and draws nothing: nearly every row is.
    await expect(card.getByText('In library')).toBeAttached();
  });

  test('a night lists its real runs with a Sync on each row, totals every run, and folds away starts that stacked nothing', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1100 });
    await setup(page, connected);
    const plan = { ...finished, id: '7a1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f', target: 'Flaming Star Nebula', objectId: 'IC405', exposureS: null, framesStacked: null, framesDropped: null, durationS: 9000, startedAt: new Date(now - 8 * 3_600_000).toISOString(), endedAt: new Date(now - 5.5 * 3_600_000).toISOString() };
    const empty = { ...finished, id: '8b1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f', target: 'M39', objectId: 'M39', framesStacked: 0, framesDropped: 0, durationS: 120, startedAt: new Date(now - 10 * 3_600_000).toISOString(), endedAt: new Date(now - 9.9 * 3_600_000).toISOString() };
    let posted: unknown = null;
    await page.route('**/api/telescopes/seestar-1/scope/log', r => r.fulfill(json(ok({
      recording: { recording: false, manual: false, sessionId: null, reason: null }, keepDays: 365, syncsSubFrames: true,
      sessions: [finished, plan, empty],
    }))));
    await page.route(`**/api/telescopes/seestar-1/scope/log/${plan.id}/sync`, async r => { posted = r.request().postDataJSON(); await r.fulfill(json(ok({ started: true, objectId: 'IC405' }))); });
    await page.goto('/control/seestar-1?tab=history');
    const night = page.getByRole('region', { name: /^Night of / });
    // M 81 (2 h) and the plan's target (2 h 30 m) both count; the plan reports no stack, so no partial "integrated" figure is shown.
    await expect(night.getByRole('heading').getByText('4h 30m', { exact: true })).toBeVisible();
    await expect(night.getByText('M39')).toHaveCount(0);
    await night.getByRole('button', { name: 'Show 1 more with nothing stacked' }).click();
    await expect(night.getByText('M39')).toBeVisible();
    await night.getByRole('button', { name: 'Sync Flaming Star Nebula to library' }).click();
    // The row's sync uses the telescope's own sub-frame choice.
    await expect.poll(() => posted).toEqual({ includeSubFrames: true });
  });
});
