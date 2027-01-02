import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  addEvents, addSample, closeOpenSessions, getEvents, getKeepDays, pruneExpired, resumableSessions, setKeepDays, deleteSession, getSamples, getSession, listSessions, pruneBefore, sampleFrom, sessionCsv, startSession,
} from '../../server/lib/seestar/scopeLogStore.js';
import { ScopeRecorder, type Imaging, type RecorderDeps } from '../../server/lib/seestar/scopeRecorder.js';
import type { ScopeTelemetry } from '../../server/lib/seestar/telemetry.js';

function telemetry(patch: { battery?: number; cpu?: number; signal?: number; freeMb?: number; working?: string[]; charging?: boolean; filterPos?: number } = {}): ScopeTelemetry {
  return {
    readAt: '2026-10-31T20:00:00Z',
    device: { name: null, model: 'Seestar S50 Pro', firmware: '9.75', system: null, focalLengthMm: 260, fNumber: 5, capabilities: [] },
    power: { batteryPercent: patch.battery ?? 90, chargerStatus: 'Discharging', charging: patch.charging ?? false, cpuTempC: patch.cpu ?? 41, batteryTempC: 25, batteryTempState: 'normal', overTemp: false },
    network: { signalDbm: patch.signal ?? -50, frequencyMhz: 5805, band: '5' },
    storage: { volumes: [{ name: 'emmc', state: 'mounted', totalMb: 106330, freeMb: patch.freeMb ?? 72000, usedPercent: 39 }], current: 'emmc', usbConnected: false },
    mount: { armClosed: false, eqMode: true, tracking: true, moveType: 'none' },
    pointing: { raHours: 5.5, decDeg: -5.4, altDeg: 52.1, azDeg: 181.2 },
    tilt: { x: 0, y: -1, z: 0, angleDeg: 89.8 },
    cameras: { main: null, wide: null },
    focusers: { main: { state: 'idle', position: 1580, max: 2600 }, wide: null },
    filterWheel: { names: ['dark', 'IRCUT', 'LP'], position: patch.filterPos ?? 2, exposureSec: [] },
    solve: null,
    polar: null,
    activity: { working: patch.working ?? [], viewMode: null, viewState: null },
    clock: { iso: null, timeZone: null, driftSeconds: null },
    location: { latitude: 36.1, longitude: -97.9 },
    settings: [],
    events: [],
  };
}

const scopeIds: string[] = [];
const newScope = () => {
  const id = `log-test-${randomUUID()}`;
  scopeIds.push(id);
  return id;
};

afterEach(() => {
  for (const id of scopeIds.splice(0)) for (const s of listSessions(id, 1000)) deleteSession(id, s.id);
});

/** A recorder whose clock, telescope list, job and readings the test drives. */
function rig(id: string, over: Partial<RecorderDeps> = {}) {
  const clock = { at: new Date('2026-10-31T20:00:00Z') };
  let imaging: Imaging | null = null;
  let reads: Array<ScopeTelemetry | Error> = [];
  const deps: RecorderDeps = {
    now: () => new Date(clock.at),
    scopes: () => [{ id, host: 'seestar.local' }],
    imaging: () => imaging,
    read: async () => {
      const next = reads.shift() ?? telemetry();
      if (next instanceof Error) throw next;
      return next;
    },
    night: () => '2026-10-31',
    ...over,
  };
  const recorder = new ScopeRecorder(deps);
  return {
    recorder,
    setImaging: (value: Imaging | null) => { imaging = value; },
    queue: (...values: Array<ScopeTelemetry | Error>) => { reads = values; },
    tick: async (seconds = 15) => {
      clock.at = new Date(clock.at.getTime() + seconds * 1000);
      await recorder.tick();
    },
  };
}

const capture: Imaging = { reason: 'capture', target: 'M42', framesTaken: 12, framesStacked: 11 };

describe('scope recorder', () => {
  it('keeps the counts the run ended on, which a short run only has once it has stopped', async () => {
    const id = newScope();
    let figures = { exposureS: 10, stacked: null as number | null, dropped: null as number | null };
    const r = rig(id, { run: () => figures });
    r.setImaging(capture);
    await r.tick();
    r.setImaging(null);
    figures = { exposureS: 10, stacked: 4, dropped: 1 };
    await r.tick();
    expect(listSessions(id)[0]).toMatchObject({ framesStacked: 4, framesDropped: 1 });
  });

  it('starts a new session for a new run, so its count does not replace the one before', async () => {
    const id = newScope();
    let figures = { exposureS: 10, stacked: 17 as number | null, dropped: 0 as number | null, runNumber: 1 };
    const r = rig(id, { run: () => figures });
    r.setImaging(capture);
    await r.tick();
    // Stopped and started again inside the grace the recorder gives a run that goes quiet.
    r.setImaging(null);
    await r.tick();
    figures = { exposureS: 10, stacked: 9, dropped: 0, runNumber: 2 };
    r.setImaging(capture);
    await r.tick();
    expect(listSessions(id).map(session => session.framesStacked).sort()).toEqual([17, 9].sort());
  });

  it('takes the filter from the frames being stacked, not from before the wheel had turned', async () => {
    const id = newScope();
    const r = rig(id);
    r.setImaging({ ...capture, framesStacked: 0 });
    r.queue(telemetry({ filterPos: 1 }), telemetry({ filterPos: 2 }), telemetry({ filterPos: 1 }));
    await r.tick();
    expect(listSessions(id)[0].filterName).toBe('IRCUT');
    r.setImaging(capture);
    await r.tick();
    await r.tick();
    expect(listSessions(id)[0].filterName).toBe('LP');
  });

  it('stops reading on Disconnect, even while the telescope keeps imaging, and resumes on Connect', async () => {
    const id = newScope();
    const r = rig(id);
    r.setImaging(capture);
    r.queue(telemetry(), telemetry());
    await r.tick();
    expect(listSessions(id)).toHaveLength(1);
    expect(r.recorder.state(id).recording).toBe(true);

    r.recorder.setPaused(id, true);
    expect(r.recorder.state(id).recording).toBe(false);
    // The telescope is still imaging; a paused recorder must not open a new session or read anything.
    await r.tick();
    await r.tick();
    expect(listSessions(id)).toHaveLength(1);
    expect(r.recorder.state(id).recording).toBe(false);

    r.recorder.setPaused(id, false);
    r.queue(telemetry());
    await r.tick();
    expect(r.recorder.state(id).recording).toBe(true);
  });

  it('logs one storage-full event when free space falls under the line, and none while there is room', async () => {
    const id = newScope();
    const r = rig(id);
    r.setImaging(capture);
    r.queue(telemetry({ freeMb: 72000 }), telemetry({ freeMb: 300 }), telemetry({ freeMb: 100 }));
    await r.tick();
    await r.tick();
    await r.tick();
    const events = getEvents(listSessions(id)[0].id).filter(e => e.event === 'Storage');
    expect(events).toHaveLength(1);
    expect(events[0].state).toBe('full');
  });

  it('logs a plan the telescope runs by itself', async () => {
    const id = newScope();
    const r = rig(id, { plan: async () => true });
    r.queue(telemetry());
    await r.tick();
    expect(listSessions(id)[0]).toMatchObject({ reason: 'plan' });
  });

  it('splits a plan into one named session per target, so each shows in History', async () => {
    const id = newScope();
    let now: Imaging = { reason: 'plan', target: null, framesTaken: null, framesStacked: null };
    const r = rig(id, { plan: async () => now });
    // Still slewing to the first target: the session starts without a name and takes it as soon as the plan names it.
    await r.tick();
    now = { reason: 'plan', target: 'Triangulum Galaxy', framesTaken: null, framesStacked: 40 };
    await r.tick();
    expect(listSessions(id)).toHaveLength(1);
    expect(listSessions(id)[0]).toMatchObject({ reason: 'plan', target: 'Triangulum Galaxy', framesStacked: 40 });
    now = { reason: 'plan', target: "Bode's Galaxy", framesTaken: null, framesStacked: 5 };
    await r.tick();
    const sessions = listSessions(id);
    expect(sessions.map(x => x.target).sort()).toEqual(["Bode's Galaxy", 'Triangulum Galaxy']);
    expect(sessions.find(x => x.target === 'Triangulum Galaxy')?.endedAt).not.toBeNull();
  });

  it('keeps the measurements and the picture going on every reading of a capture, with no page open', async () => {
    const id = newScope();
    const watched: string[] = [];
    const r = rig(id, { keepWatching: scope => watched.push(scope) });
    await r.tick();
    expect(watched).toEqual([]);
    r.setImaging(capture);
    await r.tick();
    await r.tick();
    expect(watched).toEqual([id, id]);
  });

  it('keeps watching through a plan that names its target', async () => {
    const id = newScope();
    const watched: string[] = [];
    const r = rig(id, { keepWatching: scope => watched.push(scope), plan: async () => ({ reason: 'plan', target: 'M33', framesTaken: null, framesStacked: null }) });
    await r.tick();
    await r.tick();
    expect(watched).toEqual([id, id]);
  });

  it('logs nothing while the telescope is idle', async () => {
    const id = newScope();
    const r = rig(id);
    await r.tick();
    await r.tick();
    expect(listSessions(id)).toEqual([]);
    expect(r.recorder.state(id).recording).toBe(false);
  });

  it('logs a capture from its first frame, with the frame counts, and keeps going a minute after it ends', async () => {
    const id = newScope();
    const r = rig(id);
    r.setImaging(capture);
    r.queue(telemetry({ battery: 90 }), telemetry({ battery: 89 }), telemetry({ battery: 88 }));
    await r.tick();
    await r.tick();
    await r.tick();
    expect(r.recorder.state(id)).toMatchObject({ recording: true, manual: false, reason: 'capture' });

    r.setImaging(null);
    r.queue(telemetry({ battery: 87 }), telemetry({ battery: 87 }), telemetry({ battery: 86 }), telemetry({ battery: 86 }));
    for (let i = 0; i < 4; i++) await r.tick();
    expect(r.recorder.state(id).recording).toBe(true);
    await r.tick();
    expect(r.recorder.state(id).recording).toBe(false);

    const [session] = listSessions(id);
    expect(session).toMatchObject({ night: '2026-10-31', reason: 'capture', target: 'M42', samples: 7, startBattery: 90, endBattery: 86, minBattery: 86 });
    expect(session.endedAt).not.toBeNull();
    expect(getSamples(session.id)[0]).toMatchObject({ framesTaken: 12, framesStacked: 11, batteryPercent: 90, signalDbm: -50, focuserPos: 1580, filterPos: 2, azDeg: 181.2 });
    expect(getSamples(session.id).at(-1)?.framesTaken).toBeNull();
  });

  it('keeps the filter the wheel was on at the session\'s first reading, and not one moved to later', async () => {
    const id = newScope();
    const r = rig(id);
    r.setImaging(capture);
    r.queue(telemetry({ filterPos: 2 }), telemetry({ filterPos: 1 }));
    await r.tick();
    await r.tick();
    expect(listSessions(id)[0].filterName).toBe('LP');
  });

  it('keeps one session when a plan follows a capture', async () => {
    const id = newScope();
    const r = rig(id);
    r.setImaging(capture);
    await r.tick();
    r.setImaging({ reason: 'plan', target: null, framesTaken: null, framesStacked: null });
    await r.tick();
    expect(listSessions(id)).toHaveLength(1);
  });

  it('logs on request for a night imaged with the Seestar\'s own app, until switched off', async () => {
    const id = newScope();
    const r = rig(id);
    r.recorder.setManual(id, true);
    await r.tick();
    await r.tick();
    expect(r.recorder.state(id)).toMatchObject({ recording: true, manual: true, reason: 'manual' });

    r.recorder.setManual(id, false);
    for (let i = 0; i < 5; i++) await r.tick();
    expect(r.recorder.state(id).recording).toBe(false);
    expect(listSessions(id)[0].samples).toBe(6);
  });

  it('skips a reading it could not take, and ends the session when the telescope stays silent', async () => {
    const id = newScope();
    const r = rig(id);
    r.setImaging(capture);
    r.queue(telemetry(), new Error('unreachable'));
    await r.tick();
    await r.tick();
    r.queue(...Array.from({ length: 19 }, () => new Error('unreachable')));
    for (let i = 0; i < 19; i++) await r.tick();
    // The twentieth failed read closes the session at its one good reading.
    const [first] = listSessions(id);
    expect(first).toMatchObject({ samples: 1, endedAt: expect.any(String) });
    expect(r.recorder.state(id).sessionId).not.toBe(first.id);
    // The capture is still running, so the next tick starts a fresh session.
    r.queue(telemetry());
    await r.tick();
    expect(listSessions(id)).toHaveLength(2);
  });

  it('removes a session that never got a reading', async () => {
    const id = newScope();
    const r = rig(id);
    r.recorder.setManual(id, true);
    r.queue(...Array.from({ length: 25 }, () => new Error('down')));
    for (let i = 0; i < 25; i++) await r.tick();
    r.recorder.stop();
    expect(listSessions(id)).toEqual([]);
  });

  it('tells the library figures job when a session ends, so a plan\'s frames can be saved on it', async () => {
    const id = newScope();
    const ended: string[] = [];
    const r = rig(id, { ended: sessionId => { ended.push(sessionId); } });
    r.recorder.setManual(id, true);
    await r.tick();
    await r.tick();
    r.recorder.stop();
    expect(ended).toEqual(listSessions(id).map(x => x.id));
    expect(ended).toHaveLength(1);
  });

  it('survives the figures job failing', async () => {
    const id = newScope();
    const r = rig(id, { ended: () => { throw new Error('library locked'); } });
    r.recorder.setManual(id, true);
    await r.tick();
    expect(() => r.recorder.stop()).not.toThrow();
    expect(listSessions(id)[0].endedAt).not.toBeNull();
  });

  it('ends a session whose telescope has been removed', async () => {
    const id = newScope();
    let present = true;
    const r = rig(id, { scopes: () => (present ? [{ id, host: 'seestar.local' }] : []) });
    r.setImaging(capture);
    await r.tick();
    present = false;
    await r.tick();
    expect(r.recorder.state(id).recording).toBe(false);
    expect(listSessions(id)[0].endedAt).not.toBeNull();
  });

  it('does not run two ticks over each other', async () => {
    const id = newScope();
    let reads = 0;
    const r = rig(id, { read: async () => { reads++; await new Promise(res => setTimeout(res, 20)); return telemetry(); } });
    r.setImaging(capture);
    await Promise.all([r.recorder.tick(), r.recorder.tick(), r.recorder.tick()]);
    expect(reads).toBe(1);
  });
});

describe('scope log store', () => {
  it('summarizes a session by its readings', () => {
    const id = newScope();
    const sessionId = startSession({ telescopeId: id, night: '2026-10-31', reason: 'capture', target: 'M31', at: new Date('2026-10-31T20:00:00Z') });
    const take = (minutes: number, battery: number, cpu: number, signal: number, freeMb: number) =>
      addSample(sessionId, sampleFrom(telemetry({ battery, cpu, signal, freeMb }), new Date(Date.UTC(2026, 9, 31, 20, minutes)), null));
    take(0, 95, 40, -45, 70000);
    take(30, 80, 52, -71, 65000);
    take(60, 66, 48, -52, 60000);
    const summary = getSession(id, sessionId)!;
    expect(summary).toMatchObject({ samples: 3, durationS: 3600, startBattery: 95, endBattery: 66, minBattery: 66, maxCpuTempC: 52, minSignalDbm: -71, minFreeMb: 60000 });
  });

  it('says a session was plugged in only when every reading was charging', () => {
    const id = newScope();
    const run = (flags: boolean[]) => {
      const sessionId = startSession({ telescopeId: id, night: '2026-10-31', reason: 'capture', target: 'M31', at: new Date('2026-10-31T20:00:00Z') });
      flags.forEach((charging, i) => addSample(sessionId, sampleFrom(telemetry({ battery: 100, charging }), new Date(Date.UTC(2026, 9, 31, 20, i)), null)));
      return getSession(id, sessionId)!;
    };
    expect(run([true, true, true]).pluggedIn).toBe(true);
    expect(run([true, false, true]).pluggedIn).toBe(false);
    expect(run([false, false]).pluggedIn).toBe(false);
  });

  it('writes a CSV with a header and a row per reading, booleans as 1 and 0', () => {
    const id = newScope();
    const sessionId = startSession({ telescopeId: id, night: '2026-10-31', reason: 'manual', target: null, at: new Date('2026-10-31T20:00:00Z') });
    addSample(sessionId, sampleFrom(telemetry({ battery: 77, working: ['Imaging', 'View'] }), new Date('2026-10-31T20:00:15Z'), { taken: 3, stacked: 2 }));
    const lines = sessionCsv(sessionId).trimEnd().split('\n');
    expect(lines[0]).toBe('at,batteryPercent,charging,cpuTempC,batteryTempC,signalDbm,freeMb,armClosed,tracking,raHours,decDeg,altDeg,azDeg,tiltDeg,focuserPos,filterPos,working,framesTaken,framesStacked,heaterOn,cloudPercent,humidityPercent,dewPointC,windKmh,target,siteName,latitude,longitude');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('2026-10-31T20:00:15.000Z,77,0,41,25,-50,72000,0,1,5.5,-5.4,52.1,181.2,89.8,1580,2,"Imaging,View",3,2,,,,,,,,,');
  });

  it('neutralizes a spreadsheet formula in a reading', () => {
    const telescopeId = newScope();
    const id = startSession({ telescopeId, night: '2026-10-31', reason: 'manual', target: null, at: new Date('2026-10-31T20:00:00Z') });
    addSample(id, sampleFrom(telemetry({ working: ['=2+2'] }), new Date('2026-10-31T20:00:00Z'), null));
    expect(sessionCsv(id)).toContain("'=2+2");
  });

  it('stores only the readings, never the scope\'s identity or network details', () => {
    const id = newScope();
    const sessionId = startSession({ telescopeId: id, night: '2026-10-31', reason: 'manual', target: null, at: new Date() });
    addSample(sessionId, sampleFrom(telemetry(), new Date(), null));
    const columns = Object.keys(getSamples(sessionId)[0]);
    expect(columns.filter(c => /ssid|pass|serial|key|ip|mac|lat|lon/i.test(c))).toEqual([]);
  });

  it('closes sessions a restart left open, at their last reading', () => {
    const id = newScope();
    const sessionId = startSession({ telescopeId: id, night: '2026-10-31', reason: 'capture', target: null, at: new Date('2026-10-31T20:00:00Z') });
    addSample(sessionId, sampleFrom(telemetry(), new Date('2026-10-31T20:10:00Z'), null));
    expect(getSession(id, sessionId)?.endedAt).toBeNull();
    closeOpenSessions(new Date('2026-11-01T00:00:00Z'));
    expect(getSession(id, sessionId)?.endedAt).toBe('2026-10-31T20:10:00.000Z');
  });

  it('picks a session back up after a short restart instead of starting another', async () => {
    const id = newScope();
    const before = startSession({ telescopeId: id, night: '2026-10-31', reason: 'plan', target: null, at: new Date('2026-10-31T20:00:00Z') });
    addSample(before, sampleFrom(telemetry(), new Date('2026-10-31T20:10:00Z'), null));
    const restartAt = new Date('2026-10-31T20:13:00Z');
    const resumable = resumableSessions(restartAt, 10 * 60_000).filter(s => s.telescopeId === id);
    expect(resumable).toEqual([{ id: before, telescopeId: id, reason: 'plan' }]);

    closeOpenSessions(restartAt, new Set(resumable.map(s => s.id)));
    expect(getSession(id, before)?.endedAt).toBeNull();

    const r = rig(id, { plan: async () => true });
    r.recorder.resume(resumable);
    expect(r.recorder.state(id)).toMatchObject({ recording: true, sessionId: before });
    r.queue(telemetry(), telemetry());
    await r.tick();
    await r.tick();
    expect(listSessions(id)).toHaveLength(1);
    expect(getSamples(before).length).toBe(3);
  });

  it('closes a session a long outage left open, and does not resume a hand recording', () => {
    const id = newScope();
    const old = startSession({ telescopeId: id, night: '2026-10-31', reason: 'capture', target: null, at: new Date('2026-10-31T20:00:00Z') });
    addSample(old, sampleFrom(telemetry(), new Date('2026-10-31T20:10:00Z'), null));
    const manual = startSession({ telescopeId: id, night: '2026-10-31', reason: 'manual', target: null, at: new Date('2026-10-31T23:00:00Z') });
    addSample(manual, sampleFrom(telemetry(), new Date('2026-10-31T23:05:00Z'), null));
    const restartAt = new Date('2026-10-31T23:07:00Z');
    expect(resumableSessions(restartAt, 10 * 60_000).filter(s => s.telescopeId === id)).toEqual([]);
    closeOpenSessions(restartAt);
    expect(getSession(id, old)?.endedAt).toBe('2026-10-31T20:10:00.000Z');
    expect(getSession(id, manual)?.endedAt).toBe('2026-10-31T23:05:00.000Z');
  });

  it('ends a resumed session after the grace period when the job finished during the restart', async () => {
    const id = newScope();
    const before = startSession({ telescopeId: id, night: '2026-10-31', reason: 'capture', target: 'M42', at: new Date('2026-10-31T20:00:00Z') });
    addSample(before, sampleFrom(telemetry(), new Date('2026-10-31T20:00:10Z'), null));
    const r = rig(id);
    r.recorder.resume([{ id: before, telescopeId: id, reason: 'capture' }]);
    for (let i = 0; i < 6; i++) { r.queue(telemetry()); await r.tick(); }
    expect(r.recorder.state(id).recording).toBe(false);
    expect(getSession(id, before)?.endedAt).not.toBeNull();
  });

  it('keeps finished sessions for the number of days it is set to, and for good when set to forever', () => {
    const id = newScope();
    const old = startSession({ telescopeId: id, night: '2026-01-01', reason: 'capture', target: null, at: new Date('2026-01-01T20:00:00Z') });
    addSample(old, sampleFrom(telemetry(), new Date('2026-01-01T20:10:00Z'), null));
    closeOpenSessions(new Date('2026-01-02T00:00:00Z'));
    const now = new Date('2026-06-01T00:00:00Z');
    try {
      setKeepDays(0);
      expect(getKeepDays()).toBe(0);
      expect(pruneExpired(now)).toBe(0);
      expect(getSession(id, old)).not.toBeNull();
      setKeepDays(180);
      pruneExpired(now);
      expect(getSession(id, old)).not.toBeNull(); // 151 days old
      setKeepDays(90);
      pruneExpired(now);
      expect(getSession(id, old)).toBeNull();
    } finally {
      setKeepDays(365);
    }
  });

  it('records where a session took place once, from its first reading, using the observing site when it has a position', async () => {
    const id = newScope();
    const r = rig(id, { site: () => ({ name: 'Prairie View, Oklahoma', latitude: 36.1, longitude: -97.9 }) });
    r.setImaging(capture);
    r.queue(telemetry(), telemetry());
    await r.tick();
    await r.tick();
    const [session] = listSessions(id);
    expect(session).toMatchObject({ latitude: 36.1, longitude: -97.9, siteName: 'Prairie View, Oklahoma' });
  });

  it('falls back to the telescope\'s own position when the site has none, and leaves a session with neither unplaced', async () => {
    const withScope = newScope();
    const a = rig(withScope, { site: () => ({ name: 'Home', latitude: null, longitude: null }) });
    a.setImaging(capture);
    a.queue(telemetry());
    await a.tick();
    expect(listSessions(withScope)[0]).toMatchObject({ latitude: 36.1, longitude: -97.9, siteName: null });

    const bare = newScope();
    const b = rig(bare);
    b.setImaging(capture);
    b.queue({ ...telemetry(), location: { latitude: null, longitude: null } });
    await b.tick();
    expect(listSessions(bare)[0]).toMatchObject({ latitude: null, longitude: null, siteName: null });
  });

  it('records whether the dew heater was on at each reading, and nothing when the scope did not say', () => {
    const id = newScope();
    const sessionId = startSession({ telescopeId: id, night: '2026-10-31', reason: 'capture', target: null, at: new Date('2026-10-31T20:00:00Z') });
    const withHeater = (value: boolean | null): ScopeTelemetry => ({ ...telemetry(), settings: value === null ? [] : [{ key: 'heater_enable', value }] });
    addSample(sessionId, sampleFrom(withHeater(null), new Date('2026-10-31T20:00:00Z'), null));
    addSample(sessionId, sampleFrom(withHeater(true), new Date('2026-10-31T20:00:15Z'), null));
    addSample(sessionId, sampleFrom(withHeater(false), new Date('2026-10-31T20:00:30Z'), null));
    expect(getSamples(sessionId).map(s => s.heaterOn)).toEqual([null, true, false]);
    expect(sessionCsv(sessionId).split('\n')[0]).toContain('heaterOn');
  });

  it('keeps the events worth reading and not the per-frame heartbeat, once each', () => {
    const id = newScope();
    const sessionId = startSession({ telescopeId: id, night: '2026-10-31', reason: 'capture', target: null, at: new Date('2026-10-31T20:00:00Z') });
    const events = [
      { at: '2026-10-31T20:00:01Z', event: 'Stack', state: 'working', detail: null },
      { at: '2026-10-31T20:00:02Z', event: 'Stack', state: 'frame_complete', detail: 'no error' },
      { at: '2026-10-31T20:00:03Z', event: 'Stack', state: 'frame_complete', detail: 'star trailing' },
      { at: '2026-10-31T20:00:04Z', event: 'AutoFocus', state: 'complete', detail: null },
      { at: '2026-10-31T20:00:05Z', event: 'PlateSolve', state: null, detail: null },
    ];
    addEvents(sessionId, events);
    addEvents(sessionId, events); // the next reading sees the same recent events again
    expect(getEvents(sessionId).map(e => `${e.event}/${e.state}`)).toEqual(['Stack/frame_complete', 'AutoFocus/complete', 'PlateSolve/null']);
    deleteSession(id, sessionId);
    expect(getEvents(sessionId)).toEqual([]);
  });

  it('records the polar alignment the scope held at the start, and the forecast weather for each reading', async () => {
    const id = newScope();
    const weather = { cloudPercent: 12, humidityPercent: 70, dewPointC: 6.5, windKmh: 9 };
    const r = rig(id, { weather: () => weather });
    r.setImaging(capture);
    r.queue(
      { ...telemetry(), polar: { at: '2026-10-31T19:30:00Z', state: 'complete', totalDeg: 0.34, azimuthDeg: 0.16, altitudeDeg: -0.3, durationMs: null } },
      { ...telemetry(), polar: { at: '2026-10-31T21:00:00Z', state: 'complete', totalDeg: 2, azimuthDeg: 1, altitudeDeg: 1, durationMs: null } },
    );
    await r.tick();
    await r.tick();
    const [session] = listSessions(id);
    expect(session).toMatchObject({ polarTotalDeg: 0.34, polarAzimuthDeg: 0.16, polarAltitudeDeg: -0.3, polarAt: '2026-10-31T19:30:00Z' });
    expect(getSamples(session.id)[0]).toMatchObject(weather);
  });

  it('prunes old finished sessions and leaves recent and open ones', () => {
    const id = newScope();
    const old = startSession({ telescopeId: id, night: '2025-01-01', reason: 'capture', target: null, at: new Date('2025-01-01T20:00:00Z') });
    addSample(old, sampleFrom(telemetry(), new Date('2025-01-01T20:05:00Z'), null));
    closeOpenSessions(new Date());
    const recent = startSession({ telescopeId: id, night: '2026-10-31', reason: 'capture', target: null, at: new Date('2026-10-31T20:00:00Z') });
    const openOld = startSession({ telescopeId: id, night: '2025-02-01', reason: 'capture', target: null, at: new Date('2025-02-01T20:00:00Z') });
    pruneBefore(new Date('2026-01-01T00:00:00Z'));
    expect(getSession(id, old)).toBeNull();
    expect(getSession(id, recent)).not.toBeNull();
    expect(getSession(id, openOld)).not.toBeNull();
  });

  it('will not show or delete another telescope\'s session', () => {
    const mine = newScope();
    const other = newScope();
    const sessionId = startSession({ telescopeId: mine, night: '2026-10-31', reason: 'manual', target: null, at: new Date() });
    expect(getSession(other, sessionId)).toBeNull();
    expect(deleteSession(other, sessionId)).toBe(false);
    expect(deleteSession(mine, sessionId)).toBe(true);
  });
});
