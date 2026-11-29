import { afterEach, describe, expect, it } from 'vitest';
import { precessToJ2000 } from '../../server/lib/precession.js';
import { ScopeLink } from '../../server/lib/seestar/scopeLink.js';
import { batteryEstimate, getTelemetry, readTelemetry, resetTelemetryCache } from '../../server/lib/seestar/telemetry.js';
import { statusFromTelemetry } from '../../server/lib/seestar/native/nativeStatus.js';
import { fakeScope, newRsaKey, type FakeScope, type Reply } from './helpers/scopeFixtures.js';

const KEY = newRsaKey();

const SERIAL = 'a3497936';
const WIFI_PASSWORD = 'hunter2-wifi';
const SSID = 'HomeNetwork5G';

/** The shape a firmware 9.75 S50 Pro answers with, trimmed, plus the private fields the page must never receive. */
const DEVICE_STATE = {
  device: { name: 'ASI AIR imager', firmware_ver_string: '9.75', ios_ver: 'SEESTAR_v1.12', sn: SERIAL, cpuId: 'abc123', product_model: 'Seestar S50 Pro', focal_len: 260, fnumber: 5, can_dual_capture: true, can_4k_quality: false, can_wide_cam_af: true },
  location_lon_lat: [-86.8, 35.9],
  camera: { chip_size: [2160, 3840], pixel_size_um: 2.9, focal_len: 260, fnumber: 5, debayer_pattern: 'GR', hpc_num: 16792, gain: 200, temp: 18.5 },
  second_camera: { chip_size: [2160, 3840], pixel_size_um: 1.6, focal_len: 6, fnumber: 5, debayer_pattern: 'GR', hpc_num: 0, gain: 200 },
  focuser: { state: 'idle', max_step: 2600, step: 996 },
  second_focuser: { state: 'idle', max_step: 1023, step: 512 },
  ap: { ssid: 'Seestar_S50_ab12', is_5g: true, passwd: WIFI_PASSWORD },
  station: { server: true, freq: 5805, ip: '192.168.1.221', ssid: SSID, gateway: '192.168.1.1', sig_lev: -44, key_mgmt: 'WPA-PSK' },
  storage: { is_typec_connected: false, cur_storage: 'emmc', storage_volume: [{ name: 'emmc', state: 'mounted', total_mb: 106330, free_mb: 72236, used_percent: 39 }] },
  balance_sensor: { code: 0, data: { x: 0.01, y: -0.99, z: 0.003, angle: 89.8 } },
  mount: { move_type: 'none', close: true, tracking: false, equ_mode: true },
  pi_status: { is_overtemp: false, temp: 40.3, charger_status: 'Full', battery_capacity: 100, charge_online: true, battery_overtemp: false, battery_temp: 25, battery_temp_type: 'normal' },
};

const SETTING = {
  auto_af: true,
  alpaca_enable: true,
  heater_enable: true,
  frame_calib: false,
  password: WIFI_PASSWORD,
  calib_location: [1, 2],
  preview: { rtsp_quality: 'HighQuality', rtsp_width: 1080 },
  stack: { dbe: true, save_discrete_frame: false },
  isp_exp_ms: -999000,
};

function answer(method: string, state: { appState?: unknown } = {}): Reply {
  switch (method) {
    case 'get_device_state': return { result: DEVICE_STATE };
    case 'scope_get_equ_coord': return { result: { ra: 21.28, dec: -90 } };
    case 'scope_get_horiz_coord': return { result: [-35.9, 0] };
    case 'get_last_solve_result': return { result: { ra_dec: [2.89, 60.5], fov: [1.3476, 2.39443], focal_len: 266.47, angle: -178.3, star_number: 75, state: 'complete' } };
    case 'iscope_get_app_state': return { result: state.appState ?? { EqModePA: { state: 'complete', total: 1.05, x: -0.73, y: -0.75, lapse_ms: 85178 }, Imaging: { state: 'complete' }, View: { state: 'cancel', mode: 'none' } } };
    case 'get_wheel_setting': return { result: { names: ['dark', 'IRCUT', 'LP'], exp_sec: [2, 2, 2] } };
    case 'get_wheel_position': return { result: 2 };
    case 'pi_get_time': return { result: { year: 2026, mon: 10, day: 31, hour: 13, min: 23, sec: 43, time_zone: 'America/Chicago' } };
    case 'get_setting': return { result: SETTING };
    case 'get_sequence_setting': return { result: { delay_first: 0, park_mount: false } };
    default: return { code: 103, error: 'method not found' };
  }
}

const open: ScopeLink[] = [];
const scopes: FakeScope[] = [];

async function linkWith(handler: (method: string) => Reply): Promise<{ link: ScopeLink; scope: FakeScope }> {
  const scope = await fakeScope(frame => handler(frame.method), { verifyWith: KEY });
  scopes.push(scope);
  const link = new ScopeLink('127.0.0.1', { port: scope.port, key: () => KEY });
  open.push(link);
  return { link, scope };
}

afterEach(async () => {
  resetTelemetryCache();
  open.splice(0).forEach(l => l.close());
  await Promise.all(scopes.splice(0).map(s => s.close()));
});

describe('scope telemetry', () => {
  it('turns the scope\'s answers into one snapshot', async () => {
    const { link } = await linkWith(m => answer(m));
    // 19:23:43 in Chicago (CDT) on 31 October is 18:23:43Z; the "server" clock is 20 s behind it.
    const t = await readTelemetry(link, new Date('2026-10-31T18:23:23Z'));

    expect(t.device).toMatchObject({ model: 'Seestar S50 Pro', firmware: '9.75', focalLengthMm: 260 });
    expect(t.device.capabilities.sort()).toEqual(['dual_capture', 'wide_cam_af']);
    expect(t.power).toEqual({ batteryPercent: 100, chargerStatus: 'Full', charging: true, cpuTempC: 40.3, batteryTempC: 25, batteryTempState: 'normal', overTemp: false, minutesLeft: null, trendMinutes: null });
    expect(t.network).toEqual({ signalDbm: -44, frequencyMhz: 5805, band: '5' });
    expect(t.storage.volumes).toEqual([{ name: 'emmc', state: 'mounted', totalMb: 106330, freeMb: 72236, usedPercent: 39 }]);
    expect(t.mount).toEqual({ armClosed: true, eqMode: true, tracking: false, moveType: 'none' });
    // The scope reports positions of the date; the snapshot is J2000, like the catalog.
    const now = new Date('2026-10-31T18:23:23Z');
    const pointed = precessToJ2000({ ra: 21.28, dec: -90 }, now);
    expect(t.pointing).toEqual({ raHours: pointed.ra, decDeg: pointed.dec, altDeg: -35.9, azDeg: 0 });
    const solved = precessToJ2000({ ra: 2.89, dec: 60.5 }, now);
    expect(t.solve).toMatchObject({ raHours: solved.ra, decDeg: solved.dec });
    expect(t.cameras.main).toMatchObject({ chipWidth: 2160, chipHeight: 3840, pixelSizeUm: 2.9, debayer: 'GR', temperatureC: 18.5 });
    expect(t.cameras.wide).toMatchObject({ pixelSizeUm: 1.6, focalLengthMm: 6 });
    expect(t.focusers).toEqual({ main: { state: 'idle', position: 996, max: 2600 }, wide: { state: 'idle', position: 512, max: 1023 } });
    expect(t.filterWheel).toEqual({ names: ['dark', 'IRCUT', 'LP'], position: 2, exposureSec: [2, 2, 2] });
    expect(t.solve).toMatchObject({ fovShortDeg: 1.3476, fovLongDeg: 2.39443, focalLengthMm: 266.47, stars: 75 });
    expect(t.polar).toMatchObject({ state: 'complete', totalDeg: 1.05, azimuthDeg: -0.73, altitudeDeg: -0.75, durationMs: 85178 });
    expect(t.activity).toEqual({ working: [], stages: [], viewMode: 'none', viewState: 'cancel', stack: null });
    expect(t.clock).toEqual({ iso: '2026-10-31T18:23:43.000Z', timeZone: 'America/Chicago', driftSeconds: 20 });
    expect(t.location).toEqual({ latitude: 35.9, longitude: -86.8 });
  });

  it('never carries the serial number, the Wi-Fi name or password, or a credential-looking setting', async () => {
    const { link } = await linkWith(m => answer(m));
    const json = JSON.stringify(await readTelemetry(link));
    for (const secret of [SERIAL, WIFI_PASSWORD, SSID, 'Seestar_S50_ab12', '192.168.1.221', 'abc123', 'WPA-PSK']) {
      expect(json).not.toContain(secret);
    }
    const keys = (await readTelemetry(link)).settings.map(s => s.key);
    expect(keys).toEqual(expect.arrayContaining(['auto_af', 'alpaca_enable', 'frame_calib', 'preview.rtsp_quality', 'stack.save_discrete_frame', 'sequence.park_mount']));
    expect(keys).not.toEqual(expect.arrayContaining(['password', 'calib_location', 'isp_exp_ms']));
  });

  it('lists the jobs the scope says are running', async () => {
    const { link } = await linkWith(m => answer(m, { appState: { Imaging: { state: 'working' }, EqModePA: { state: 'complete' }, View: { state: 'working', mode: 'star' } } }));
    const t = await readTelemetry(link);
    expect(t.activity).toEqual({ working: ['Imaging', 'View'], stages: [], viewMode: 'star', viewState: 'working', stack: null });
  });

  it('reports the running stack\'s counters, including between frames, whoever started it', async () => {
    const { link } = await linkWith(m => answer(m, { appState: { View: {
      state: 'working', mode: 'star', target_name: 'NGC 891',
      Stack: { state: 'frame_complete', stacked_frame: 24, dropped_frame: 1, lapse_ms: 240_000, Exposure: { exp_ms: 10_000 } },
    } } }));
    const t = await readTelemetry(link);
    expect(t.activity.stack).toEqual({ state: 'frame_complete', stackedFrames: 24, droppedFrames: 1, exposureSec: 10, elapsedSec: 240, target: 'NGC 891' });
  });

  it('reports the steps of the running view, so autofocus is not mistaken for stacking', async () => {
    const { link } = await linkWith(m => answer(m, { appState: { View: { state: 'working', mode: 'star', Stack: { state: 'complete' }, AutoFocus: { state: 'working' } } } }));
    const t = await readTelemetry(link);
    expect(t.activity.stages).toEqual(['AutoFocus']);
  });

  it('leaves out a part the firmware does not answer, and keeps the rest', async () => {
    const { link } = await linkWith(m => (m === 'get_last_solve_result' || m === 'iscope_get_app_state' ? { code: 103, error: 'method not found' } : answer(m)));
    const t = await readTelemetry(link);
    expect(t.solve).toBeNull();
    expect(t.polar).toBeNull();
    expect(t.power.batteryPercent).toBe(100);
  });

  it('fails when the scope cannot be signed in to, instead of returning an empty snapshot', async () => {
    const scope = await fakeScope(frame => answer(frame.method), { verifyWith: KEY });
    scopes.push(scope);
    const link = new ScopeLink('127.0.0.1', { port: scope.port, key: () => newRsaKey() });
    open.push(link);
    await expect(readTelemetry(link)).rejects.toMatchObject({ kind: 'rejected-key' });
  });

  it('shares one read between several askers within a few seconds', async () => {
    const { link, scope } = await linkWith(m => answer(m));
    const [a, b] = await Promise.all([getTelemetry(link), getTelemetry(link)]);
    expect(a).toBe(b);
    await getTelemetry(link);
    expect(scope.received.filter(f => f.method === 'get_device_state')).toHaveLength(1);
  });

  it('bounds the camera by the telescope\'s own exposure list rather than a guess', async () => {
    const { link } = await linkWith(m => answer(m));
    const status = statusFromTelemetry(await readTelemetry(link));
    expect(status.limits.camera).toMatchObject({ exposureMinS: 2, exposureMaxS: 2 });
    // An idle mount and focuser read as still, not as unknown.
    expect(status.mount.slewing).toBe(false);
    expect(status.focuser.isMoving).toBe(false);
  });

  it('reads a reported mount move and focuser movement as moving', async () => {
    const { link } = await linkWith(m => answer(m));
    const t = await readTelemetry(link);
    const moving = statusFromTelemetry({
      ...t,
      mount: { ...t.mount, moveType: 'slew' },
      focusers: { ...t.focusers, main: t.focusers.main ? { ...t.focusers.main, state: 'moving' } : null },
      cameras: { ...t.cameras, main: t.cameras.main ? { ...t.cameras.main, state: 'exposing', fanSpeed: 2 } : null },
    });
    expect(moving.mount.slewing).toBe(true);
    expect(moving.focuser.isMoving).toBe(true);
    expect(moving.camera).toMatchObject({ state: 2, fanSpeed: 2 });
  });

  it('estimates the time left from a longer history than the page keeps', async () => {
    expect(batteryEstimate([{ at: 0, battery: 80, charging: false }, { at: 30 * 60_000, battery: 70, charging: false }])).toEqual({ minutesLeft: 210, trendMinutes: 30 });
    expect(batteryEstimate([{ at: 0, battery: 80, charging: false }, { at: 5 * 60_000, battery: 79, charging: false }])).toEqual({ minutesLeft: null, trendMinutes: 5 });
    expect(batteryEstimate([{ at: 0, battery: 80, charging: true }, { at: 30 * 60_000, battery: 90, charging: false }])).toEqual({ minutesLeft: null, trendMinutes: null });
  });

  it('carries the estimate in the snapshot after ten minutes of readings', async () => {
    let battery = 80;
    const { link } = await linkWith(m => (m === 'get_device_state'
      ? { result: { ...DEVICE_STATE, pi_status: { ...DEVICE_STATE.pi_status, battery_capacity: battery, charge_online: false, charger_status: 'Discharging' } } }
      : answer(m)));
    const first = await readTelemetry(link, new Date('2026-10-31T18:00:00Z'));
    expect(first.power.minutesLeft).toBeNull();
    battery = 70;
    const later = await readTelemetry(link, new Date('2026-10-31T18:31:00Z'));
    expect(later.power).toMatchObject({ batteryPercent: 70, charging: false, minutesLeft: 217, trendMinutes: 31 });
  });

  it('dates a kept solve when it first sees it, and only moves the date when the result changes', async () => {
    let solve = { ra_dec: [2.89, 60.5], fov: [1.3476, 2.39443], focal_len: 266.47, angle: -178.3, star_number: 75, state: 'complete' };
    const { link } = await linkWith(m => (m === 'get_last_solve_result' ? { result: solve } : answer(m)));
    const first = await readTelemetry(link, new Date('2026-10-31T18:00:00Z'));
    expect(first.solve?.at).toBe('2026-10-31T18:00:00.000Z');
    const same = await readTelemetry(link, new Date('2026-10-31T19:00:00Z'));
    expect(same.solve?.at).toBe('2026-10-31T18:00:00.000Z');
    solve = { ...solve, star_number: 80 };
    const changed = await readTelemetry(link, new Date('2026-10-31T20:00:00Z'));
    expect(changed.solve?.at).toBe('2026-10-31T20:00:00.000Z');
  });

  it('keeps the scope\'s own progress events, newest first, without the status chatter', async () => {
    const { link, scope } = await linkWith(m => answer(m));
    await readTelemetry(link);
    scope.push({ Event: 'PiStatus', battery_capacity: 99 });
    scope.push({ Event: 'AutoFocus', state: 'start' });
    scope.push({ Event: 'PlateSolve', state: 'fail', error: 'solve failed' });
    await new Promise(resolve => setTimeout(resolve, 30));
    const events = link.recentEvents();
    expect(events.map(e => e.event)).toEqual(['PlateSolve', 'AutoFocus']);
    expect(events[0]).toMatchObject({ state: 'fail', detail: 'solve failed' });
  });
});
