import type { ScopeTelemetry } from '../../../server/lib/seestar/telemetry.js';

/** A complete telemetry snapshot of an imaging Seestar, for tests that log readings. */
export function telemetryFixture(): ScopeTelemetry {
  return {
    readAt: '2026-11-14T04:00:00Z',
    device: { name: null, model: 'Seestar S50 Pro', firmware: '9.75', system: null, focalLengthMm: 260, fNumber: 5, capabilities: [] },
    power: { batteryPercent: 90, chargerStatus: 'Discharging', charging: false, cpuTempC: 41, batteryTempC: 25, batteryTempState: 'normal', overTemp: false },
    network: { signalDbm: -50, frequencyMhz: 5805, band: '5' },
    storage: { volumes: [{ name: 'emmc', state: 'mounted', totalMb: 106330, freeMb: 72000, usedPercent: 39 }], current: 'emmc', usbConnected: false },
    mount: { armClosed: false, eqMode: true, tracking: true, moveType: 'none' },
    pointing: { raHours: 9.9, decDeg: 69, altDeg: 52.1, azDeg: 181.2 },
    tilt: { x: 0, y: -1, z: 0, angleDeg: 89.8 },
    cameras: { main: null, wide: null },
    focusers: { main: { state: 'idle', position: 1580, max: 2600 }, wide: null },
    filterWheel: { names: ['dark', 'IRCUT', 'LP'], position: 1, exposureSec: [] },
    solve: null,
    polar: null,
    activity: { working: [], viewMode: null, viewState: null },
    clock: { iso: null, timeZone: null, driftSeconds: null },
    location: { latitude: 35.9, longitude: -86.8 },
    settings: [],
    events: [],
  };
}
