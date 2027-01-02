import { describe, expect, it } from 'vitest';
import type { ScopeTelemetry } from '../../src/lib/api/seestarScope';
import type { SeestarStatus } from '../../src/lib/api/seestarControl';
import { batteryMinutesLeft, evaluateReadiness, freeGb, issuesOf, passingOf, separationDegrees, type CheckId } from '../../src/lib/scopeReadiness';

function telemetry(patch: Partial<ScopeTelemetry> = {}): ScopeTelemetry {
  return {
    readAt: '2026-10-31T18:00:00Z',
    device: { name: null, model: 'Seestar S50 Pro', firmware: '9.75', system: null, focalLengthMm: 260, fNumber: 5, capabilities: [] },
    power: { batteryPercent: 100, chargerStatus: 'Full', charging: true, cpuTempC: 40, batteryTempC: 25, batteryTempState: 'normal', overTemp: false },
    network: { signalDbm: -44, frequencyMhz: 5805, band: '5' },
    storage: { volumes: [{ name: 'emmc', state: 'mounted', totalMb: 106330, freeMb: 72236, usedPercent: 39 }], current: 'emmc', usbConnected: false },
    mount: { armClosed: false, eqMode: true, tracking: true, moveType: 'none' },
    pointing: { raHours: 1, decDeg: 2, altDeg: 3, azDeg: 4 },
    tilt: { x: 0, y: -1, z: 0, angleDeg: 90 },
    cameras: { main: null, wide: null },
    focusers: { main: null, wide: null },
    filterWheel: { names: ['dark', 'IRCUT', 'LP'], position: 2, exposureSec: [2, 2, 2] },
    solve: null,
    polar: { state: 'complete', totalDeg: 0.3, azimuthDeg: 0.2, altitudeDeg: 0.2, durationMs: 1000 },
    activity: { working: [], viewMode: null, viewState: null },
    clock: { iso: '2026-10-31T18:00:00Z', timeZone: 'America/Chicago', driftSeconds: 2 },
    location: { latitude: 36.1, longitude: -97.9 },
    settings: [],
    events: [],
    ...patch,
  };
}

const status = { reachable: true, mount: { connected: true } } as unknown as SeestarStatus;
const levelOf = (checks: ReturnType<typeof evaluateReadiness>['checks'], id: CheckId) => checks.find(c => c.id === id)?.level;
const run = (t: ScopeTelemetry | null, extra: Partial<Parameters<typeof evaluateReadiness>[0]> = {}) =>
  evaluateReadiness({ telemetry: t, status, keyPresent: true, site: { latitude: 36.1, longitude: -97.9 }, ...extra });

describe('scope readiness', () => {
  it('is ready when everything is in order', () => {
    const { verdict, checks } = run(telemetry());
    expect(verdict).toBe('ready');
    expect(checks.every(c => c.level === 'ok')).toBe(true);
    expect(checks.map(c => c.id)).toEqual(expect.arrayContaining(['link', 'control', 'battery', 'storage', 'wifi', 'polar', 'filter', 'clock', 'thermal', 'location']));
  });

  it('asks for the key before the control channel can be judged', () => {
    const { verdict, checks } = run(null, { keyPresent: false });
    expect(levelOf(checks, 'control')).toBe('warn');
    expect(verdict).toBe('check');
  });

  it('fails the control channel when the key is there but the scope does not answer', () => {
    expect(levelOf(run(null, { keyPresent: true }).checks, 'control')).toBe('fail');
  });

  it('explains a telescope that does not answer, not a button that cannot help (#99)', () => {
    const away = { reachable: false, mount: { connected: false } } as unknown as SeestarStatus;
    const { checks } = run(null, { status: away, keyPresent: true });
    expect(checks.find(c => c.id === 'link')).toMatchObject({ level: 'fail', hint: 'unreachable' });
    // The key is there: the channel is down because the telescope is, not because a file is missing.
    expect(checks.find(c => c.id === 'control')).toMatchObject({ level: 'fail', hint: 'unreachable' });
    // Reachable but not connected: the usual hint (press Connect).
    const idle = { reachable: true, mount: { connected: false } } as unknown as SeestarStatus;
    expect(run(null, { status: idle, keyPresent: true }).checks.find(c => c.id === 'link')).toEqual({ id: 'link', level: 'warn', value: null });
    expect(run(null, { status: idle, keyPresent: true }).checks.find(c => c.id === 'control')?.hint).toBeUndefined();
  });

  it('judges the battery by level, and by whether it is charging', () => {
    const level = (percent: number, charging: boolean) => levelOf(run(telemetry({ power: { ...telemetry().power, batteryPercent: percent, charging } })).checks, 'battery');
    expect(level(80, false)).toBe('ok');
    expect(level(35, false)).toBe('warn');
    expect(level(10, false)).toBe('fail');
    expect(level(10, true)).toBe('ok');
  });

  it('judges free space, Wi-Fi and temperature at their thresholds', () => {
    const storage = (freeMb: number) => levelOf(run(telemetry({ storage: { volumes: [{ name: 'emmc', state: null, totalMb: 1, freeMb, usedPercent: null }], current: 'emmc', usbConnected: null } })).checks, 'storage');
    expect([storage(10 * 1024), storage(3 * 1024), storage(500)]).toEqual(['ok', 'warn', 'fail']);
    const wifi = (signalDbm: number) => levelOf(run(telemetry({ network: { signalDbm, frequencyMhz: 5805, band: '5' } })).checks, 'wifi');
    expect([wifi(-50), wifi(-70), wifi(-80)]).toEqual(['ok', 'warn', 'fail']);
    const cpu = (cpuTempC: number, overTemp = false) => levelOf(run(telemetry({ power: { ...telemetry().power, cpuTempC, overTemp } })).checks, 'thermal');
    expect([cpu(45), cpu(72), cpu(50, true)]).toEqual(['ok', 'warn', 'fail']);
  });

  it('leaves the arm out, since every start raises it', () => {
    expect(run(telemetry({ mount: { armClosed: true, eqMode: false, tracking: false, moveType: null } })).verdict).toBe('ready');
  });

  it('lists the clock, the position and the two links only when they need a look', () => {
    expect(passingOf(run(telemetry()).checks).map(c => c.id)).toEqual(['battery', 'storage', 'wifi', 'polar', 'filter', 'thermal']);
    const off = run(telemetry({ clock: { iso: null, timeZone: null, driftSeconds: 120 }, location: { latitude: 37.6, longitude: -97.9 } })).checks;
    expect(issuesOf(off).map(c => c.id)).toEqual(['clock', 'location']);
    expect(off.find(c => c.id === 'location')?.awayKm).toBeCloseTo(166.8, 1);
  });

  it('fails on the Dark filter', () => {
    expect(levelOf(run(telemetry({ filterWheel: { names: ['dark', 'IRCUT', 'LP'], position: 0, exposureSec: [] } })).checks, 'filter')).toBe('fail');
  });

  it('rates polar alignment only in EQ mode, and says so when there is none on record', () => {
    const polar = (totalDeg: number) => levelOf(run(telemetry({ polar: { state: 'complete', totalDeg, azimuthDeg: 0, altitudeDeg: 0, durationMs: 0 } })).checks, 'polar');
    expect([polar(0.3), polar(1.05)]).toEqual(['ok', 'warn']);
    expect(levelOf(run(telemetry({ polar: null })).checks, 'polar')).toBe('info');
    expect(levelOf(run(telemetry({ mount: { armClosed: false, eqMode: false, tracking: false, moveType: null } })).checks, 'polar')).toBeUndefined();
  });

  it('warns about a clock that has drifted, and a scope that thinks it is somewhere else', () => {
    const drift = (driftSeconds: number) => levelOf(run(telemetry({ clock: { iso: null, timeZone: null, driftSeconds } })).checks, 'clock');
    expect([drift(-5), drift(120), drift(900)]).toEqual(['ok', 'warn', 'fail']);
    expect(levelOf(run(telemetry({ location: { latitude: 51.5, longitude: -0.1 } })).checks, 'location')).toBe('warn');
  });

  it('does not report the scope as busy when what it is busy with is the imaging', () => {
    const scope = telemetry({ activity: { working: ['View', 'SecondView'], viewMode: null, viewState: null } });
    const { checks } = evaluateReadiness({ telemetry: scope, status: undefined, keyPresent: true, imaging: true });
    expect(checks.find(c => c.id === 'busy')).toBeUndefined();
  });

  it('warns while the scope is busy with its own job', () => {
    const { checks } = run(telemetry({ activity: { working: ['Imaging'], viewMode: null, viewState: null } }));
    expect(checks.find(c => c.id === 'busy')).toEqual({ id: 'busy', level: 'warn', value: 'Imaging' });
  });

  it('is blocked by any failure, and lists failures before warnings', () => {
    const result = run(telemetry({ power: { ...telemetry().power, batteryPercent: 10, charging: false }, clock: { iso: null, timeZone: null, driftSeconds: 120 } }));
    expect(result.verdict).toBe('blocked');
    expect(issuesOf(result.checks).map(c => c.id)).toEqual(['battery', 'clock']);
  });

  it('has no verdict when it has nothing to go on', () => {
    expect(evaluateReadiness({ telemetry: null, status: undefined, keyPresent: null }).verdict).toBe('unknown');
  });
});

describe('scope readiness helpers', () => {
  it('measures the distance between the scope\'s position and the site', () => {
    expect(separationDegrees({ latitude: 36.1, longitude: -97.9 }, { latitude: 36.1, longitude: -97.9 })).toBe(0);
    expect(separationDegrees({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 })).toBeCloseTo(1, 3);
  });

  it('reads free space from the volume the scope saves to', () => {
    expect(freeGb(telemetry())).toBeCloseTo(70.54, 1);
    expect(freeGb(telemetry({ storage: { volumes: [], current: null, usbConnected: null } }))).toBeNull();
  });

  it('works out how long the battery will last from how fast it is falling', () => {
    const t = (min: number, battery: number) => ({ at: min * 60_000, battery });
    expect(batteryMinutesLeft([t(0, 80), t(10, 70)], false)).toBe(70);
    expect(batteryMinutesLeft([t(0, 80), t(10, 70)], true)).toBeNull();
    expect(batteryMinutesLeft([t(0, 80), t(1, 79)], false)).toBeNull();
    expect(batteryMinutesLeft([t(0, 80), t(5, 78)], false)).toBeNull();
    expect(batteryMinutesLeft([t(0, 80), t(10, 80)], false)).toBeNull();
    expect(batteryMinutesLeft([t(0, 80)], false)).toBeNull();
  });
});
