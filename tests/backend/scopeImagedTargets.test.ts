import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { addSample, deleteSession, listSessions, sampleFrom, startSession } from '../../server/lib/seestar/scopeLogStore.js';
import { catalogIdForLoggedTarget, loadScopeImagedIds, MIN_IMAGED_SAMPLES } from '../../server/lib/seestar/scopeImagedTargets.js';
import type { ScopeTelemetry } from '../../server/lib/seestar/telemetry.js';

const scopeIds: string[] = [];
afterEach(() => {
  // Only the sessions this test created, by their telescope id.
  for (const id of scopeIds.splice(0)) for (const s of listSessions(id, 1000)) deleteSession(id, s.id);
});

function viewing(): ScopeTelemetry {
  return {
    readAt: '2026-11-16T20:00:00Z',
    device: { name: null, model: 'Seestar S50 Pro', firmware: '9.75', system: null, focalLengthMm: 260, fNumber: 5, capabilities: [] },
    power: { batteryPercent: 90, chargerStatus: 'Discharging', charging: false, cpuTempC: 30, batteryTempC: 7, batteryTempState: 'normal', overTemp: false },
    network: { signalDbm: -50, frequencyMhz: 5805, band: '5' },
    storage: { volumes: [], current: null, usbConnected: false },
    mount: { armClosed: false, eqMode: true, tracking: true, moveType: 'none' },
    pointing: { raHours: 9.9, decDeg: 69, altDeg: 50, azDeg: 30 },
    tilt: { x: 0, y: 0, z: 0, angleDeg: 90 },
    cameras: { main: null, wide: null },
    focusers: { main: null, wide: null },
    filterWheel: { names: [], position: 0, exposureSec: [] },
    solve: null,
    polar: null,
    activity: { working: ['View', 'SecondView'], viewMode: null, viewState: null },
    clock: { iso: null, timeZone: null, driftSeconds: null },
    location: { latitude: 35.9, longitude: -86.8 },
    settings: [],
    events: [],
  } as unknown as ScopeTelemetry;
}

function logSession(target: string, reason: 'capture' | 'plan' | 'manual', samples: number): void {
  const telescopeId = `imaged-test-${randomUUID()}`;
  scopeIds.push(telescopeId);
  const start = new Date('2026-11-17T05:00:00Z');
  const sessionId = startSession({ telescopeId, night: '2026-11-16', reason, target, at: start });
  for (let i = 0; i < samples; i++) addSample(sessionId, sampleFrom(viewing(), new Date(start.getTime() + i * 15000), null));
}

describe('catalogIdForLoggedTarget', () => {
  it('maps the names the scope logs onto one catalog id', () => {
    expect(catalogIdForLoggedTarget('M81')).toBe('M81');
    expect(catalogIdForLoggedTarget('M 81')).toBe('M81');
    expect(catalogIdForLoggedTarget("Bode's Galaxy")).toBe('M81');
  });

  it('gives null for a free pointing or an empty name', () => {
    expect(catalogIdForLoggedTarget('Sky 7.67h +4.8°')).toBeNull();
    expect(catalogIdForLoggedTarget('  ')).toBeNull();
  });
});

describe('loadScopeImagedIds', () => {
  it('counts a target the scope viewed for at least ten minutes', () => {
    logSession('M 81', 'capture', MIN_IMAGED_SAMPLES);
    expect(loadScopeImagedIds().has('M81')).toBe(true);
  });

  it('ignores a short session and a hand recording', () => {
    logSession('NGC891', 'plan', MIN_IMAGED_SAMPLES - 1);
    logSession('NGC253', 'manual', MIN_IMAGED_SAMPLES + 10);
    const ids = loadScopeImagedIds();
    expect(ids.has('NGC891')).toBe(false);
    expect(ids.has('NGC253')).toBe(false);
  });
});
