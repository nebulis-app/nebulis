import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ScopeLink } from '../../server/lib/seestar/scopeLink.js';
import { readTelemetry, resetTelemetryCache } from '../../server/lib/seestar/telemetry.js';
import { fakeScope, newRsaKey, type FakeScope, type Reply } from './helpers/scopeFixtures.js';

/**
 * The telemetry the server really sends, written to a file the Mac and iPhone apps decode in their own tests. The Swift model once read
 * `wheel` while the server sent `filterWheel`; the field is optional, so nothing failed and server-mode Control never saw the wheel. Each side's
 * own tests passed, so the pair is pinned here: the file is what `readTelemetry` produces, and the app test decodes that file.
 *
 * Never edit the file by hand. After a change to the telemetry: NEBULIS_WRITE_SCOPE_FIXTURES=1 npx vitest run tests/backend/scopeTelemetryWire.test.ts
 */
const FIXTURE = path.resolve(__dirname, '../fixtures/scope/telemetry.server.json');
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


const scopes: FakeScope[] = [];
const links: ScopeLink[] = [];
afterEach(async () => {
  resetTelemetryCache();
  links.splice(0).forEach(l => l.close());
  await Promise.all(scopes.splice(0).map(s => s.close()));
});

describe('the telemetry the apps decode', () => {
  it('is the file the app tests read', async () => {
    const scope = await fakeScope(frame => answer(frame.method), { verifyWith: KEY });
    scopes.push(scope);
    const link = new ScopeLink('127.0.0.1', { port: scope.port, key: () => KEY });
    links.push(link);
    const telemetry = await readTelemetry(link, new Date('2026-12-17T20:00:00Z'));
    const json = `${JSON.stringify(telemetry, null, 2)}\n`;
    if (process.env.NEBULIS_WRITE_SCOPE_FIXTURES === '1') fs.writeFileSync(FIXTURE, json);
    expect(fs.readFileSync(FIXTURE, 'utf8')).toBe(json);
    // The field the Mac once never read.
    expect(telemetry.filterWheel.names.length).toBeGreaterThan(0);
  });
});
