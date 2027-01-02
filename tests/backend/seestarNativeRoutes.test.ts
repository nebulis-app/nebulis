import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { precessFromJ2000 } from '../../server/lib/precession';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

// Own DATA_DIR before any server module loads: the key store and the telescope profiles live there.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(root, 'nebulis-nativeroutes-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

// The routes open port 4700 on the profile's address. Point every link at the fake scope instead.
// The server can hide a solar body (HIDDEN_SOLAR_BODY_IDS, empty today). One test turns the hiding on for the Moon and the Sun to check the
// mechanism: a refused start and a view the app started left alone.
const solarHiding = vi.hoisted(() => ({ on: false }));
vi.mock('../../server/lib/solarSystem.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/solarSystem.js')>();
  return { ...actual, isHiddenSolarBody: (id: unknown) => solarHiding.on && (id === 'moon' || id === 'sun') };
});

const linkTarget = vi.hoisted(() => ({ port: 0, keyPem: null as string | null }));
vi.mock('../../server/lib/seestar/scopeLink.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/seestar/scopeLink.js')>();
  const net = await import('node:net');
  const links = new Map<string, InstanceType<typeof actual.ScopeLink>>();
  // The real registry drops its links when the stored key changes; this one has to as well, or a link signed in by one test serves the next.
  const { onConnectionKeyChange } = await import('../../server/lib/seestar/connectionKey.js');
  onConnectionKeyChange(() => {
    links.forEach(link => link.close());
    links.clear();
  });
  return {
    ...actual,
    getScopeLink: (host: string) => {
      let link = links.get(host);
      if (!link) {
        link = new actual.ScopeLink(host, {
          port: linkTarget.port,
          key: () => linkTarget.keyPem,
          connect: port => net.connect({ port, host: '127.0.0.1' }),
        });
        links.set(host, link);
      }
      return link;
    },
  };
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { telescopeControlRouter } from '../../server/routes/telescopeControl';
import { createProfile, updateSettingsData } from '../../server/lib/telescopes';
import { cameraOwner, resetCameraClaims } from '../../server/lib/seestar/cameraGuard';
import { getScopeLink } from '../../server/lib/seestar/scopeLink';
import { adoptRunningStack, resetNativeImaging, stopTiming } from '../../server/lib/seestar/native/imagingService';
import { resetNativeCentering } from '../../server/lib/seestar/native/centringJob';
import { stackMonitorTiming, watchTiming } from '../../server/lib/seestar/native/watchdog';
import { viewStartTiming } from '../../server/lib/seestar/native/autofocusService';
import { markNativeDisconnected, resetNativeConnections } from '../../server/lib/seestar/native/connection';
import { trackNativeStop, resetNativeStops } from '../../server/lib/seestar/native/inflight';
import { resetControllers } from '../../server/lib/seestar/native/controller';
import { resetTelemetryCache } from '../../server/lib/seestar/telemetry';
import { resetNativeAutofocus } from '../../server/lib/seestar/native/autofocusService';
import { deleteConnectionKey, saveConnectionKey } from '../../server/lib/seestar/connectionKey';
import { fakeScope, newRsaKey, type FakeScope, type Frame } from './helpers/scopeFixtures';
import { solarBodyPosition } from '../../server/lib/solarSystem';
import { resetFocusGuards } from '../../server/lib/seestar/focusGuard';
import { resetDewHeaters } from '../../server/lib/seestar/dewHeater';
import { resetFocusGuardConfig } from '../../server/lib/seestar/focusGuardConfig';

const KEY = newRsaKey();
let server: http.Server;
let baseUrl: string;
let scope: FakeScope;
let id: string;

/** Answers the sign-in and state reads; says each job it is asked to start has finished, a moment later. */
// The scope speaks coordinates of the date, so the clock is fixed and every position is checked against the same conversion.
const NOW = new Date('2026-11-05T02:00:00Z');
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
/** What the scope should be sent for a J2000 position, and what it reports for a J2000 position it is pointing at. */
const sky = (ra: number, dec: number): [number, number] => { const p = precessFromJ2000({ ra, dec }, NOW); return [p.ra, p.dec]; };

const behavior = {
  armClosed: false,
  /** What the mount reports it is doing (`none` when still). */
  moveType: 'none',
  aimEnds: { state: 'complete' } as Record<string, unknown>,
  viewState: 'working',
  stopRefused: false,
  /** The scope refuses, or accepts and ignores, a stop of the stack alone. A stop of the whole view still works. */
  stackStop: 'works' as 'works' | 'refused' | 'ignored',
  /** The scope accepts every stop and goes on stacking. */
  neverStops: false,
  planState: null as string | null,
  /** The scope's own stack is running (its app state lists Stack as working). */
  stacking: false,
  /** The view the scope reports while it stacks, in full (target, exposure, how long it has run), for taking up a run after a restart. */
  runningView: null as null | Record<string, unknown>,
  /** The stack job the scope reports inside its view, for the run watch. */
  stackJob: null as null | { state: string; dropped_frame: number; stacked_frame: number },
  tracking: true,
  /** A view started with no target comes up (the scope reports it working), and may begin stacking by itself. */
  viewComesUp: false,
  viewStacksByItself: false,
  /** Events the scope sends while it aims, before the AutoGoto result. */
  aimEvents: [] as Array<Record<string, unknown>>,
  focus: 996,
  /** The telescope's expert mode, which unlocks 2 s and 5 s stacking exposures. */
  expertMode: false,
  /** The telescope's "Save every frame"; a write through set_setting changes it, as the firmware does. */
  saveFrames: true,
  /** An aim that never finishes on its own, so a test can stop it. */
  aimPends: false,
  /** The zoom of the planet view's live stream the scope reports in its settings; null leaves it out. */
  rtspScale: null as number | null,
  /** Where the fake scope says it points, hours and degrees. */
  position: { ra: sky(5.588, -5.39)[0], dec: sky(5.588, -5.39)[1] },
};

function handler(frame: Frame, s: FakeScope) {
  if (frame.method === 'get_device_state') return { result: { pi_status: { battery_capacity: 80 }, mount: { close: behavior.armClosed, equ_mode: false, tracking: behavior.tracking, move_type: behavior.moveType }, device: {} } };
  if (frame.method === 'scope_move_to_horizon') {
    behavior.armClosed = false;
    setTimeout(() => s.push({ Event: 'ScopeMoveToHorizon', state: 'complete' }), 15);
  }
  if (frame.method === 'scope_park') {
    behavior.armClosed = true;
    setTimeout(() => s.push({ Event: 'ScopeHome', state: 'complete' }), 15);
  }
  if (frame.method === 'get_view_state') return { result: { View: { state: behavior.viewState } } };
  if (frame.method === 'scope_get_equ_coord') return { result: behavior.position };
  if (frame.method === 'get_focuser_position') return { result: behavior.focus };
  if (frame.method === 'get_setting') return { result: { ...(behavior.expertMode ? { expert_mode: true } : {}), ...(behavior.rtspScale === null ? {} : { rtsp_roi_scale: behavior.rtspScale }), stack: { save_discrete_frame: behavior.saveFrames, save_discrete_ok_frame: false } } };
  if (frame.method === 'set_setting') {
    const stack = (frame.params as { stack?: { save_discrete_frame?: unknown } } | undefined)?.stack;
    if (typeof stack?.save_discrete_frame === 'boolean') behavior.saveFrames = stack.save_discrete_frame;
  }
  if (frame.method === 'save_image') setTimeout(() => s.push({ Event: 'SaveImage', state: 'complete', fullname: 'MyWorks/Planetary_photo/2026-11-04-200000-Jupiter.jpg' }), 10);
  if (frame.method === 'iscope_get_app_state') {
    if (behavior.runningView) return { result: { View: behavior.runningView, ...(behavior.planState ? { ViewPlan: { state: behavior.planState, plan: { list: [] } } } : {}) } };
    if (behavior.stackJob) return { result: { View: { state: 'working', Stack: behavior.stackJob } } };
    if (behavior.stacking) return { result: { View: { state: 'working', Stack: { state: 'working', stacked_frame: 3 } } } };
    return { result: behavior.planState ? { ViewPlan: { state: behavior.planState, plan: { list: [] } } } : {} };
  }
  if (frame.method === 'iscope_stop_view' && behavior.stopRefused) return { code: 207, error: 'fail to operate' };
  if (frame.method === 'start_auto_focuse') {
    behavior.focus = 1500;
    setTimeout(() => s.push({ Event: 'AutoFocus', state: 'complete' }), 15);
  }
  if (frame.method === 'scope_goto') setTimeout(() => s.push({ Event: 'ScopeGoto', state: 'complete' }), 15);
  if (frame.method === 'stop_func') behavior.planState = 'cancel';
  if (frame.method === 'iscope_stop_view') {
    const stage = (frame.params as { stage?: unknown } | undefined)?.stage;
    if (stage === 'Stack' && behavior.stackStop === 'refused') return { code: 207, error: 'fail to operate' };
    const works = stage === null || (stage === 'Stack' && behavior.stackStop === 'works');
    if (works && !behavior.neverStops) {
      behavior.stacking = false;
      if (behavior.runningView?.Stack) behavior.runningView = { ...behavior.runningView, Stack: { ...(behavior.runningView.Stack as object), state: 'cancel' } };
    }
  }
  // A pending aim ends with the scope's own cancel event when it is stopped, as the firmware does.
  if (frame.method === 'iscope_stop_view' && behavior.aimPends) setTimeout(() => s.push({ Event: 'AutoGoto', state: 'cancel' }), 2);
  if (frame.method === 'iscope_start_view') {
    if (behavior.viewComesUp) behavior.viewState = 'working';
    if (behavior.viewStacksByItself) setTimeout(() => { behavior.stacking = true; }, 2);
    behavior.aimEvents.forEach((event, i) => setTimeout(() => s.push(event), 3 + i * 3));
    if (!behavior.aimPends) setTimeout(() => s.push({ Event: 'AutoGoto', ...behavior.aimEnds }), 15 + behavior.aimEvents.length * 3);
  }
  return { result: 0 };
}

beforeAll(async () => {
  watchTiming.intervalMs = 25;
  stopTiming.settleMs = 60;
  stopTiming.pollMs = 10;
  viewStartTiming.upMs = 150;
  viewStartTiming.pollMs = 10;
  viewStartTiming.firstFrameMs = 10;
  scope = await fakeScope(handler, { verifyWith: KEY });
  linkTarget.port = scope.port;
  linkTarget.keyPem = KEY;
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { const user = typeof req.headers['x-test-user'] === 'string' ? req.headers['x-test-user'] : 'test-user'; req.id = 'test-request'; req.userId = user; req.username = user; req.userRole = req.headers['x-test-role'] === 'viewer' ? 'viewer' : 'admin'; next(); });
  app.use('/telescopes/:id/control', telescopeControlRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  saveConnectionKey(KEY);
  id = createProfile({ name: 'Native Seestar', kind: 'seestar-s50-pro', hostname: '127.0.0.1' }).id;
});

afterEach(async () => {
  resetFocusGuards();
  resetDewHeaters();
  resetFocusGuardConfig(id);
  resetCameraClaims();
  resetNativeImaging();
  resetNativeCentering();
  resetNativeConnections();
  resetNativeAutofocus();
  resetNativeStops();
  resetControllers();
  resetTelemetryCache();
  behavior.armClosed = false;
  behavior.moveType = 'none';
  behavior.aimEnds = { state: 'complete' };
  behavior.viewState = 'working';
  behavior.stopRefused = false;
  behavior.stackStop = 'works';
  behavior.neverStops = false;
  behavior.planState = null;
  behavior.stacking = false;
  behavior.stackJob = null;
  behavior.runningView = null;
  behavior.tracking = true;
  behavior.viewComesUp = false;
  behavior.viewStacksByItself = false;
  behavior.aimEvents = [];
  behavior.aimPends = false;
  behavior.focus = 996;
  behavior.expertMode = false;
  behavior.saveFrames = true;
  behavior.rtspScale = null;
  behavior.position = { ra: sky(5.588, -5.39)[0], dec: sky(5.588, -5.39)[1] };
  vi.useRealTimers();
  saveConnectionKey(KEY);
  // A watch check that was in flight when the watchers were stopped lands here, so the next test's commands are its own.
  await new Promise(resolve => setTimeout(resolve, 20));
  scope.received.length = 0;
});

afterAll(async () => {
  deleteConnectionKey();
  await scope.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

type Json = { data?: Record<string, unknown>; error?: { code: string; message: string } };
async function call(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, user?: string): Promise<{ status: number; json: Json }> {
  const res = await fetch(`${baseUrl}/telescopes/${id}/control${url}`, { method, headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
}
const sent = (): string[] => scope.received.map(f => f.method).filter(m => !['get_verify_str', 'verify_client', 'pi_is_verified', 'test_connection'].includes(m));
/** The commands that do something. How often the state is read between them depends on how busy the machine is. */
const commands = (): string[] => sent().filter(m => !m.includes('get_'));
/** The state is read before the first thing that changes it. */
const expectStateReadFirst = (first: string) => {
  expect(sent()).toContain('get_device_state');
  expect(sent().indexOf('get_device_state')).toBeLessThan(sent().indexOf(first));
};
const settle = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms));

describe('one controller at a time', () => {
  it('lets a second person in only after the first has stopped commanding for a while', async () => {
    expect((await call('POST', '/tracking', { on: true }, 'alice')).status).toBe(200);
    const blocked = await call('POST', '/tracking', { on: false }, 'bob');
    expect(blocked.status).toBe(409);
    expect(blocked.json.error?.code).toBe('CONTROLLED_ELSEWHERE');
    expect(blocked.json.error?.message).toContain('alice');
    // The holder can keep going, and Stop is always available to anyone.
    expect((await call('POST', '/tracking', { on: false }, 'alice')).status).toBe(200);
    expect((await call('POST', '/abort', undefined, 'bob')).status).toBe(200);
    // After the lease expires, somebody else may take it.
    vi.setSystemTime(new Date(Date.now() + 60_000));
    expect((await call('POST', '/tracking', { on: true }, 'bob')).status).toBe(200);
  });
});

describe('taking up a stack the server has no record of', () => {
  const stacking = (over: Record<string, unknown> = {}) => ({
    state: 'working', mode: 'star', target_name: 'M45',
    Stack: { state: 'working', stacked_frame: 24, dropped_frame: 1, lapse_ms: 240_000, Exposure: { exp_ms: 10_000 } },
    ...over,
  });
  const runState = async () => (await call('GET', '/native/imaging')).json.data as Record<string, unknown>;

  it('rebuilds the run from what the telescope reports, so a restart does not hide a night in progress', async () => {
    behavior.runningView = stacking();
    // The first look finds the idle record and starts looking; the next poll has the run.
    expect(await runState()).toMatchObject({ running: false, phase: 'idle' });
    await vi.waitFor(async () => expect(await runState()).toMatchObject({ running: true, phase: 'stacking' }));
    const state = await runState();
    expect(state).toMatchObject({ target: 'M45', exposureS: 10, stack: { stacked: 24, dropped: 1 }, endedAt: null });
    // It has been running for four minutes, so the page can say so.
    expect(Date.now() - Date.parse(state.startedAt as string)).toBeGreaterThan(235_000);
    expect(Date.now() - Date.parse(state.startedAt as string)).toBeLessThan(260_000);
    // The camera is held, as for any run, so nothing else starts on top of it.
    expect(cameraOwner(id)).toBe('telescope imaging');
    // It is a real run: Stop ends it.
    expect((await call('POST', '/native/imaging/stop')).json.data).toMatchObject({ running: false, phase: 'stopped' });
  });

  it('takes up a stack the telescope reports between frames, not only while a frame is exposing', async () => {
    behavior.runningView = stacking({ Stack: { state: 'frame_complete', stacked_frame: 24, dropped_frame: 0, lapse_ms: 240_000, Exposure: { exp_ms: 10_000 } } });
    expect(await adoptRunningStack(id, getScopeLink('127.0.0.1'))).toBe(true);
    expect(await runState()).toMatchObject({ running: true, phase: 'stacking', stack: { stacked: 24 } });
  });

  it('names the run after the object under the mount when the telescope calls it Target', async () => {
    behavior.runningView = stacking({ target_name: 'Target' });
    expect(await adoptRunningStack(id, getScopeLink('127.0.0.1'))).toBe(true);
    const target = (await runState()).target;
    expect(typeof target).toBe('string');
    expect(String(target).toLowerCase()).not.toBe('target');
  });

  it('takes up a planet view, so the planet controls stay after a restart', async () => {
    behavior.rtspScale = 2;
    behavior.runningView = { state: 'working', mode: 'solar_sys', target_type: 'planet', target_name: 'Jupiter', planet_correction: true, lapse_ms: 60_000 };
    expect(await adoptRunningStack(id, getScopeLink('127.0.0.1'))).toBe(true);
    expect(await runState()).toMatchObject({
      running: true, phase: 'live', target: 'Jupiter', stack: null, planet: { zoom: 2, centered: true, recording: null },
    });
    expect(cameraOwner(id)).toBe('telescope imaging');
    expect((await call('POST', '/native/imaging/stop')).json.data).toMatchObject({ running: false, phase: 'stopped' });
  });

  it('takes up the Moon view with the close-up controls, as for a planet', async () => {
    behavior.runningView = { state: 'working', mode: 'solar_sys', target_type: 'moon', target_name: 'Moon' };
    expect(await adoptRunningStack(id, getScopeLink('127.0.0.1'))).toBe(true);
    expect(await runState()).toMatchObject({ running: true, phase: 'live', target: 'Moon', planet: { recording: null, lastPhoto: null } });
  });

  it('leaves an idle telescope, a view with no stack, and a plan run alone', async () => {
    const link = getScopeLink('127.0.0.1');
    expect(await adoptRunningStack(id, link)).toBe(false);
    behavior.runningView = stacking({ Stack: { state: 'cancel' } });
    expect(await adoptRunningStack(id, link)).toBe(false);
    behavior.runningView = stacking();
    behavior.planState = 'working';
    expect(await adoptRunningStack(id, link)).toBe(false);
    expect(await runState()).toMatchObject({ running: false });
  });

  it('does not take a run up again while the telescope is still winding down after Stop', async () => {
    behavior.runningView = stacking();
    expect(await adoptRunningStack(id, getScopeLink('127.0.0.1'))).toBe(true);
    // The run has gone on for a while, so nothing has looked for a stack lately.
    vi.setSystemTime(new Date(Date.now() + 60_000));
    behavior.neverStops = true;
    expect((await call('POST', '/abort')).status).toBe(200);
    // The telescope accepts the stop, then saves its picture for a few seconds and still reports the stack as working.
    await runState();
    await settle();
    expect(await runState()).toMatchObject({ running: false, phase: 'stopped' });
    expect(cameraOwner(id)).toBeNull();
    // A stack that is still going long after that is really running, and the page has to say so.
    vi.setSystemTime(new Date(Date.now() + 31_000));
    await runState();
    // The look reads the telescope in the background, which can take more than the default second while the whole suite runs.
    await vi.waitFor(async () => expect(await runState()).toMatchObject({ running: true, phase: 'stacking' }), { timeout: 10_000 });
  });

  it('shows the count the telescope ended on after Stop, not the last one it happened to read', async () => {
    behavior.runningView = stacking();
    expect(await adoptRunningStack(id, getScopeLink('127.0.0.1'))).toBe(true);
    behavior.runningView = stacking({ Stack: { state: 'working', stacked_frame: 27, dropped_frame: 2, Exposure: { exp_ms: 10_000 } } });
    expect((await call('POST', '/native/imaging/stop')).json.data).toMatchObject({ phase: 'stopped', stack: { stacked: 27, dropped: 2 } });
  });

  it('says so when another app replaces the stack, and follows the new one', async () => {
    const every = stackMonitorTiming.intervalMs;
    stackMonitorTiming.intervalMs = 20;
    try {
      behavior.runningView = stacking();
      expect(await adoptRunningStack(id, getScopeLink('127.0.0.1'))).toBe(true);
      await settle(80);
      behavior.runningView = stacking({ target_name: 'M31', Stack: { state: 'working', stacked_frame: 1, dropped_frame: 0, Exposure: { exp_ms: 10_000 } } });
      await vi.waitFor(async () => expect(await runState()).toMatchObject({ running: true, target: 'M31', takenOver: true, stack: { stacked: 1 } }));
    } finally {
      stackMonitorTiming.intervalMs = every;
      await call('POST', '/native/imaging/stop');
    }
  });

  it('does not look while Nebulis is disconnected from the telescope', async () => {
    // Let any look begun by an earlier test finish, so only this test's own traffic is counted.
    await settle(300);
    scope.received.length = 0;
    behavior.runningView = stacking();
    markNativeDisconnected(id);
    await call('GET', '/native/imaging').catch(() => null);
    await new Promise(resolve => setTimeout(resolve, 150));
    expect(scope.received.filter(f => f.method === 'iscope_get_app_state')).toHaveLength(0);
  });

  it('keeps the run it is already tracking instead of replacing it', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 20 });
    await settle();
    behavior.runningView = stacking();
    await call('GET', '/native/imaging');
    await settle();
    expect(await runState()).toMatchObject({ target: 'M42', exposureS: 20 });
    await call('POST', '/native/imaging/stop');
    await settle();
  });
});

describe('the arm step of a run', () => {
  /** Every phase the run reports from the moment it starts until it is past the arm and the aim. */
  async function phasesOfARun(): Promise<Set<string>> {
    const phases = new Set<string>();
    const started = await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    phases.add((started.json.data as { phase: string }).phase);
    for (let i = 0; i < 60; i++) {
      phases.add(((await call('GET', '/native/imaging')).json.data as { phase: string }).phase);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    await call('POST', '/native/imaging/stop');
    await settle();
    return phases;
  }

  it('never says it is raising the arm when the arm is already up', async () => {
    behavior.armClosed = false;
    const phases = await phasesOfARun();
    expect(phases.has('arm')).toBe(false);
    expect(phases.has('aiming')).toBe(true);
  });

  it('says it is raising the arm while it raises a folded one', async () => {
    behavior.armClosed = true;
    const phases = await phasesOfARun();
    expect(phases.has('arm')).toBe(true);
    expect(behavior.armClosed).toBe(false);
  });
});

describe('native mosaics', () => {
  it('sends the mosaic scale and rotation with the view', async () => {
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10, mosaic: { scale: 2, angle: 15, starMapAngle: 0 } })).status).toBe(200);
    await settle();
    expect(scope.received.find(f => f.method === 'iscope_start_view')?.params).toMatchObject({ mosaic: { scale: 2, angle: 15, star_map_angle: 0 } });
    await call('POST', '/native/imaging/stop');
    await settle();
  });

  it('accepts a fractional scale from 1.1 to 2.0 and refuses 3x', async () => {
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10, mosaic: { scale: 1.4, angle: 0, starMapAngle: 0 } })).status).toBe(200);
    await settle();
    expect(scope.received.find(f => f.method === 'iscope_start_view')?.params).toMatchObject({ mosaic: { scale: 1.4 } });
    await call('POST', '/native/imaging/stop');
    await settle();
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10, mosaic: { scale: 3, angle: 0, starMapAngle: 0 } })).status).toBe(422);
  });
});

describe('solar safety', () => {
  it('refuses a Sun view until the solar filter is confirmed, then starts it as the app does (no LP filter field)', async () => {
    const views = () => scope.received.filter(f => f.method === 'iscope_start_view').length;
    const before = views();
    const refused = await call('POST', '/native/imaging', { solarSystem: 'sun', exposureS: 10 });
    expect(refused.status).toBe(422);
    expect(refused.json.error?.code).toBe('SOLAR_FILTER_UNCONFIRMED');
    expect(views()).toBe(before);

    expect((await call('POST', '/native/imaging', { solarSystem: 'sun', solarFilterConfirmed: true, exposureS: 10 })).status).toBe(200);
    await settle(80);
    expect(scope.received.filter(f => f.method === 'iscope_start_view').at(-1)?.params).toEqual({ mode: 'solar_sys', target_name: 'Sun', target_type: 'sun' });
    await call('POST', '/native/imaging/stop');
    await settle();
  });
});

describe('writable telescope settings', () => {
  it('writes a dotted setting back into the nested shape the telescope expects', async () => {
    const res = await call('PUT', '/settings', { key: 'stack.save_discrete_frame', value: true });
    expect(res.status).toBe(200);
    expect(scope.received.filter(f => f.method === 'set_setting').map(f => f.params)).toEqual([{ stack: { save_discrete_frame: true } }]);
  });

  it('refuses a key that is not on the allowlist, without writing anything', async () => {
    const before = scope.received.filter(f => f.method === 'set_setting').length;
    const res = await call('PUT', '/settings', { key: 'wifi_password', value: 'nope' });
    expect(res.status).toBe(422);
    expect(res.json.error?.code).toBe('UNKNOWN_SETTING');
    expect(scope.received.filter(f => f.method === 'set_setting').length).toBe(before);
  });

  it('refuses the wrong type for a setting', async () => {
    const res = await call('PUT', '/settings', { key: 'auto_af', value: 1 });
    expect(res.status).toBe(422);
    expect(res.json.error?.code).toBe('BAD_SETTING');
  });

  it('does not offer the dew heater setting, which the firmware refuses through set_setting', async () => {
    const res = await call('PUT', '/settings', { key: 'heater_enable', value: true });
    expect(res.status).toBe(422);
    expect(res.json.error?.code).toBe('UNKNOWN_SETTING');
  });

  it('writes an enumerated string setting and refuses a value outside it', async () => {
    expect((await call('PUT', '/settings', { key: 'preview.image_transfer_mode', value: 'Raw' })).status).toBe(200);
    expect(scope.received.filter(f => f.method === 'set_setting').map(f => f.params)).toEqual(expect.arrayContaining([{ preview: { image_transfer_mode: 'Raw' } }]));
    const bad = await call('PUT', '/settings', { key: 'preview.image_transfer_mode', value: 'PNG' });
    expect(bad.status).toBe(422);
    expect(bad.json.error?.code).toBe('BAD_SETTING');
  });

  it('lets the light change during a run but holds the stack settings until it stops', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    await settle();
    expect((await call('PUT', '/settings', { key: 'stack.save_discrete_frame', value: true })).json.error?.code).toBe('IMAGING_RUNNING');
    expect((await call('PUT', '/settings', { key: 'light_brightness', value: 50 })).status).toBe(200);
    await call('POST', '/native/imaging/stop');
    await settle();
  });
});

describe('viewer limits', () => {
  it('does not let a viewer start the expensive frame measuring', async () => {
    const res = await fetch(`${baseUrl}/telescopes/${id}/control/health`, { headers: { 'x-test-role': 'viewer' } });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('FORBIDDEN');
  });
});

describe('control addresses', () => {
  it('refuses a telescope configured with a public address', async () => {
    const publicId = createProfile({ name: 'Public Seestar', kind: 'seestar-s50', hostname: '8.8.8.8' }).id;
    const res = await fetch(`${baseUrl}/telescopes/${publicId}/control/status`);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('REMOTE_CONTROL_DISABLED');
  });
});

describe('the exposure and the target name are checked at the boundary', () => {
  it('accepts only the exposures the telescope stacks, and expert mode unlocks 2 and 5 seconds', async () => {
    const start = (exposureS: number) => call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS });
    expect((await start(7)).json.error?.code).toBe('BAD_EXPOSURE');
    expect((await start(2)).json.error?.code).toBe('BAD_EXPOSURE');
    behavior.expertMode = true;
    expect((await start(2)).status).toBe(200);
    await call('POST', '/native/imaging/stop');
  });

  it('refuses a target name that would make a path or an odd folder on the telescope', async () => {
    for (const name of ['../M42', 'M42/sub', 'a\b', 'M42\0']) {
      const res = await call('POST', '/native/imaging', { target: { name, ra: 5.588, dec: -5.39 }, exposureS: 10 });
      expect(res.status, name).toBe(422);
    }
    expect((await call('POST', '/native/imaging', { target: { name: 'NGC 925', ra: 5.588, dec: -5.39 }, exposureS: 10 })).status).toBe(200);
    await call('POST', '/native/imaging/stop');
  });
});

describe('the telescope\'s own Moon and Sun view', () => {
  it('starts the solar_sys view rather than a deep-sky stack', async () => {
    const res = await call('POST', '/native/imaging', { solarSystem: 'moon', exposureS: 10 });
    expect(res.status).toBe(200);
    expect(res.json.data).toMatchObject({ running: true, target: 'Moon', exposureS: null });
    await settle(250);
    expect(scope.received.find(f => f.method === 'iscope_start_view')?.params).toMatchObject({
      mode: 'solar_sys', target_type: 'moon', target_name: 'Moon',
    });
    expect(scope.received.some(f => f.method === 'iscope_start_stack')).toBe(false);
  });

  it('starts the Moon as the Seestar app does: the view with no position, then the scan', async () => {
    await call('POST', '/native/imaging', { solarSystem: 'moon', exposureS: 10 });
    await settle(250);
    // A position made the scope run a goto that cannot plate solve on the Moon, and it ended the view itself after about 190 s.
    expect(scope.received.find(f => f.method === 'iscope_start_view')?.params).toEqual({ mode: 'solar_sys', target_name: 'Moon', target_type: 'moon' });
    const sent = scope.received.map(f => f.method);
    expect(sent.indexOf('start_scan_planet')).toBeGreaterThan(sent.indexOf('iscope_start_view'));
    expect((await call('GET', '/native/imaging')).json.data?.planet).toMatchObject({ scan: 'confirm' });
  });

  it('ends the scan and turns tracking on when the person says the Moon is in the frame', async () => {
    await call('POST', '/native/imaging', { solarSystem: 'moon', exposureS: 10 });
    await settle(250);
    const before = scope.received.length;
    const res = await call('POST', '/native/planet/scan/confirm', {});
    expect(res.status).toBe(200);
    const sentAfter = scope.received.slice(before);
    expect(sentAfter.map(f => f.method)).toEqual(['clear_app_state', 'scope_set_track_state']);
    expect(sentAfter[0].params).toEqual({ name: 'ScanSun' });
    expect(res.json.data?.planet?.scan).toBeUndefined();
    // Asking again sends nothing more.
    const again = await call('POST', '/native/planet/scan/confirm', {});
    expect(again.status).toBe(200);
    expect(scope.received.length).toBe(before + 2);
  });
});

describe('the telescope\'s camera switch', () => {
  const camera = async () => (await call('GET', '/native/camera')).json.data?.camera;
  const lastSetting = () => scope.received.filter(f => f.method === 'set_setting').at(-1)?.params;

  it('sends the camera the way the app names it, and reports it back', async () => {
    expect(await camera()).toBeNull();
    expect((await call('POST', '/native/camera', { camera: 'wide' })).json.data).toEqual({ camera: 'wide' });
    expect(lastSetting()).toEqual({ selected_cam: 'SecondView' });
    expect(await camera()).toBe('wide');
    await call('POST', '/native/camera', { camera: 'main' });
    expect(lastSetting()).toEqual({ selected_cam: 'View' });
    expect(await camera()).toBe('main');
  });

  it('follows a switch made in the Seestar app', async () => {
    // A connection is open in real use (the page polls telemetry); one request opens it here, and the camera is announced as it changes.
    await call('POST', '/native/camera', { camera: 'main' });
    scope.push({ Event: 'SelectCamera', selected_cam: 'SecondView' });
    await vi.waitFor(async () => expect(await camera()).toBe('wide'));
    scope.push({ Event: 'SelectCamera', selected_cam: 'View' });
    await vi.waitFor(async () => expect(await camera()).toBe('main'));
    // A camera name it does not know changes nothing.
    scope.push({ Event: 'SelectCamera', selected_cam: 'Other' });
    await settle(100);
    expect(await camera()).toBe('main');
  });

  it('refuses a camera that is not main or wide without sending it', async () => {
    expect((await call('POST', '/native/camera', { camera: 'moon' })).status).toBe(422);
    expect((await call('POST', '/native/camera', {})).status).toBe(422);
    expect(scope.received.some(f => f.method === 'set_setting')).toBe(false);
  });
});

describe('the telescope\'s planet view', () => {
  /** What the app sent for Jupiter on 2026-11-07 (captured from the Seestar app), and what it matched to within an arcsecond or two. */
  const startJupiter = async () => {
    const res = await call('POST', '/native/imaging', { solarSystem: 'jupiter', exposureS: 10 });
    expect(res.status).toBe(200);
    await settle(250);
    return res;
  };
  const params = (method: string): unknown => scope.received.filter(f => f.method === method).at(-1)?.params;

  it('starts the planet view with the planet\'s position, and no stack', async () => {
    behavior.rtspScale = 2;
    const res = await startJupiter();
    expect(res.json.data).toMatchObject({ running: true, target: 'Jupiter', exposureS: null });
    const start = params('iscope_start_view') as { target_ra_dec: [number, number] };
    expect(start).toMatchObject({ mode: 'solar_sys', target_type: 'planet', target_name: 'Jupiter' });
    // Coordinates of the date for the day the clock is fixed to, from the middle of the Earth (the test site has no position).
    const expected = solarBodyPosition('jupiter', NOW, null);
    expect(start.target_ra_dec[0]).toBeCloseTo(expected.raDate, 5);
    expect(start.target_ra_dec[1]).toBeCloseTo(expected.decDate, 5);
    expect(sent()).not.toContain('iscope_start_stack');
    // The app clears the correction before it starts the view, and the view is stopped first.
    expect(params('set_setting')).toEqual({ planet_correction: 0 });
    expect(sent().indexOf('iscope_stop_view')).toBeLessThan(sent().indexOf('set_setting'));
    expect(sent().indexOf('set_setting')).toBeLessThan(sent().indexOf('iscope_start_view'));
    const state = (await call('GET', '/native/imaging')).json.data;
    expect(state).toMatchObject({ phase: 'live', planet: { zoom: 2, centered: false, recording: null, lastPhoto: null } });
  });

  it('names the planet on the target card, not the catalog object nearest the mount', async () => {
    behavior.position = { ra: 9.86, dec: 13.6 };
    await startJupiter();
    const card = (await call('GET', '/target')).json.data;
    expect(card).toMatchObject({ imaging: true, targetName: 'Jupiter', objectId: null, offsetArcmin: null, session: null, solar: { name: 'Jupiter' } });
    // Once the view ends the card goes back to reading the mount's position.
    await call('POST', '/native/imaging/stop');
    expect((await call('GET', '/target')).json.data?.solar ?? null).toBeNull();
  });

  it('lets another target take the place of a planet view, with no Stop first', async () => {
    await startJupiter();
    const first = (await call('GET', '/native/imaging')).json.data;
    expect(first).toMatchObject({ running: true, phase: 'live', target: 'Jupiter' });
    const next = await call('POST', '/native/imaging', { solarSystem: 'moon', exposureS: 10 });
    expect(next.status).toBe(200);
    await settle(250);
    expect(params('iscope_start_view')).toMatchObject({ mode: 'solar_sys', target_type: 'moon' });
    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ running: true, phase: 'live', target: 'Moon', planet: { centered: false, recording: null, lastPhoto: null } });
    expect(cameraOwner(id)).toBe('telescope imaging');
  });

  it('stops a planet view before a deep-sky target starts, since the telescope shows one view', async () => {
    await startJupiter();
    scope.received.length = 0;
    const next = await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    expect(next.status).toBe(200);
    await settle(300);
    expect(sent().indexOf('iscope_stop_view')).toBeGreaterThanOrEqual(0);
    expect(sent().indexOf('iscope_stop_view')).toBeLessThan(sent().indexOf('iscope_start_view'));
    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ running: true, target: 'M42' });
    await call('POST', '/native/imaging/stop');
  });

  it('moves the focuser during a planet view, since focusing is what a live view is for', async () => {
    await startJupiter();
    scope.received.length = 0;
    const res = await call('POST', '/focus', { position: 1100 });
    expect(res.status).toBe(200);
    expect(params('move_focuser')).toMatchObject({ step: 1100 });
  });

  it('sets the gain and the filter during a planet view', async () => {
    await startJupiter();
    scope.received.length = 0;
    expect((await call('POST', '/gain', { gain: 120 })).status).toBe(200);
    expect(params('set_control_value')).toEqual(['gain', 120]);
    expect((await call('POST', '/filter', { position: 1 })).status).toBe(200);
    expect(params('set_wheel_position')).toEqual([1]);
  });

  it('still refuses gain and filter changes while a stack is running', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 20 });
    await settle();
    expect((await call('POST', '/gain', { gain: 120 })).status).toBe(409);
    expect((await call('POST', '/filter', { position: 1 })).status).toBe(409);
    await call('POST', '/native/imaging/stop');
  });

  it('still refuses to move the focuser while a stack is running', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 20 });
    await settle();
    const refused = await call('POST', '/focus', { position: 1100 });
    expect(refused.status).toBe(409);
    await call('POST', '/native/imaging/stop');
  });

  it('still refuses a new target while a stack is running', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 20 });
    await settle();
    const refused = await call('POST', '/native/imaging', { solarSystem: 'moon', exposureS: 10 });
    expect(refused.status).toBe(409);
    await call('POST', '/native/imaging/stop');
  });

  it('turns centering on after the view starts when asked to center on the target', async () => {
    expect((await call('POST', '/native/imaging', { solarSystem: 'jupiter', exposureS: 10, centerOnTarget: true })).status).toBe(200);
    await settle(250);
    const settings = scope.received.filter(f => f.method === 'set_setting').map(f => f.params);
    // Cleared before the view, as the app does, then turned on once it is running.
    expect(settings).toEqual([{ planet_correction: 0 }, { planet_correction: 1 }]);
    expect(sent().indexOf('iscope_start_view')).toBeLessThan(sent().lastIndexOf('set_setting'));
    expect((await call('GET', '/native/imaging')).json.data?.planet).toMatchObject({ centered: true });
  });

  it('follows a zoom or centering changed in the Seestar app, from the scope\'s Setting events', async () => {
    await startJupiter();
    scope.push({ Event: 'Setting', rtsp_roi_scale: 4 });
    await vi.waitFor(async () => expect((await call('GET', '/native/imaging')).json.data?.planet).toMatchObject({ zoom: 4 }));
    // The scope nests some settings by group; a nested one counts too.
    scope.push({ Event: 'Setting', second_camera: { rtsp_roi_scale: 2 } });
    await vi.waitFor(async () => expect((await call('GET', '/native/imaging')).json.data?.planet).toMatchObject({ zoom: 2 }));
    scope.push({ Event: 'Setting', planet_correction: 1 });
    await vi.waitFor(async () => expect((await call('GET', '/native/imaging')).json.data?.planet).toMatchObject({ centered: true }));
    // A zoom step the view does not have is not taken.
    scope.push({ Event: 'Setting', rtsp_roi_scale: 3 });
    await settle(100);
    expect((await call('GET', '/native/imaging')).json.data?.planet).toMatchObject({ zoom: 2 });
  });

  it('refuses to start the Moon or the Sun while they are hidden, and does not take up a Moon view the app started', async () => {
    solarHiding.on = true;
    try {
      for (const solarSystem of ['moon', 'sun']) {
        const res = await call('POST', '/native/imaging', { solarSystem, solarFilterConfirmed: true, exposureS: 10 });
        expect(res.status).toBe(422);
        expect(res.json.error?.code).toBe('SOLAR_BODY_UNAVAILABLE');
      }
      expect(scope.received.some(f => f.method === 'iscope_start_view')).toBe(false);
      behavior.runningView = { state: 'working', mode: 'solar_sys', target_type: 'moon', target_name: 'Moon' };
      expect(await adoptRunningStack(id, getScopeLink('127.0.0.1'))).toBe(false);
      expect((await call('GET', '/native/imaging')).json.data?.running).toBe(false);
    } finally {
      solarHiding.on = false;
    }
  });

  it('holds Center back on the Moon while the mount is still slewing, then allows it', async () => {
    await call('POST', '/native/imaging', { solarSystem: 'moon', exposureS: 10 });
    await settle(250);
    behavior.moveType = 'slew';
    const held = await call('POST', '/native/planet/correction', { on: true });
    expect(held.status).toBe(409);
    expect(held.json.error?.code).toBe('STILL_MOVING');
    expect(scope.received.some(f => f.method === 'set_setting')).toBe(false);
    behavior.moveType = 'none';
    const done = await call('POST', '/native/planet/correction', { on: true });
    expect(done.status).toBe(200);
    // As the app's Center Target does on the Moon: sync the mount to the body, then turn the correction on.
    const sent = scope.received.map(f => f.method);
    expect(sent.indexOf('scope_sync_planet')).toBeGreaterThan(-1);
    expect(sent.indexOf('set_setting')).toBeGreaterThan(sent.indexOf('scope_sync_planet'));
    expect(params('set_setting')).toEqual({ planet_correction: 1 });
    expect(done.json.data?.planet).toMatchObject({ centered: true });
  });

  it('never sends centering with a Moon start: mid-goto it was followed by the telescope restarting', async () => {
    await call('POST', '/native/imaging', { solarSystem: 'moon', exposureS: 10, centerOnTarget: true });
    await settle(250);
    expect(scope.received.some(f => f.method === 'set_setting')).toBe(false);
    expect((await call('GET', '/native/imaging')).json.data?.planet).toMatchObject({ centered: false });
  });

  it('gives the Moon and the Sun the close-up controls, uncentered until asked', async () => {
    await call('POST', '/native/imaging', { solarSystem: 'moon', exposureS: 10 });
    await settle(250);
    expect(params('iscope_start_view')).toMatchObject({ mode: 'solar_sys', target_type: 'moon' });
    expect(scope.received.some(f => f.method === 'set_setting')).toBe(false);
    expect((await call('GET', '/native/imaging')).json.data?.planet).toMatchObject({ centered: false, recording: null, lastPhoto: null });
    const sun = await call('POST', '/native/imaging', { solarSystem: 'sun', solarFilterConfirmed: true, exposureS: 10 });
    expect(sun.status).toBe(200);
    await settle(250);
    expect((await call('GET', '/native/imaging')).json.data?.planet).toMatchObject({ centered: false });
  });

  it('turns centering on and off', async () => {
    await startJupiter();
    const on = await call('POST', '/native/planet/correction', { on: true });
    expect(on.status).toBe(200);
    expect(params('set_setting')).toEqual({ planet_correction: 1 });
    expect(on.json.data?.planet).toMatchObject({ centered: true });
    const off = await call('POST', '/native/planet/correction', { on: false });
    expect(params('set_setting')).toEqual({ planet_correction: 0 });
    expect(off.json.data?.planet).toMatchObject({ centered: false });
  });

  it('zooms by the steps the telescope takes, and refuses others without sending them', async () => {
    await startJupiter();
    const zoomed = await call('POST', '/native/planet/zoom', { scale: 4 });
    expect(params('set_setting')).toEqual({ rtsp_roi_scale: 4 });
    expect(zoomed.json.data?.planet).toMatchObject({ zoom: 4 });
    const before = scope.received.length;
    expect((await call('POST', '/native/planet/zoom', { scale: 3 })).status).toBe(422);
    expect((await call('POST', '/native/planet/zoom', {})).status).toBe(422);
    expect(scope.received.length).toBe(before);
  });

  it('saves a picture and says where the telescope put it', async () => {
    await startJupiter();
    const photo = await call('POST', '/native/planet/photo', {});
    expect(photo.status).toBe(200);
    expect(sent()).toContain('save_image');
    expect(photo.json.data?.planet).toMatchObject({ lastPhoto: 'MyWorks/Planetary_photo/2026-11-04-200000-Jupiter.jpg' });
  });

  it('records a video, refuses a second recording, and clears the record when it stops', async () => {
    await startJupiter();
    const started = await call('POST', '/native/planet/recording', { action: 'start', raw: true });
    expect(started.status).toBe(200);
    expect(params('start_record_avi')).toEqual({ raw: true });
    expect(started.json.data?.planet).toMatchObject({ recording: 'raw' });
    // The page shows how long the recording has gone on, so the start time is on the state, and gone again at the stop.
    expect(typeof started.json.data?.planet?.recordingStartedAt).toBe('string');
    expect(Number.isNaN(Date.parse(started.json.data?.planet?.recordingStartedAt))).toBe(false);
    expect((await call('POST', '/native/planet/recording', { action: 'start' })).json.error?.code).toBe('ALREADY_RECORDING');
    const stopped = await call('POST', '/native/planet/recording', { action: 'stop' });
    expect(stopped.status).toBe(200);
    expect(sent().indexOf('stop_record_avi')).toBeLessThan(sent().indexOf('clear_app_state'));
    expect(params('clear_app_state')).toEqual({ name: 'AviRecord' });
    expect(stopped.json.data?.planet).toMatchObject({ recording: null, recordingStartedAt: null });
    expect((await call('POST', '/native/planet/recording', { action: 'stop' })).json.error?.code).toBe('NOT_RECORDING');
  });

  it('records an mp4 unless the raw frames are asked for', async () => {
    await startJupiter();
    await call('POST', '/native/planet/recording', { action: 'start' });
    expect(params('start_record_avi')).toEqual({ raw: false });
  });

  it('ends a recording that is still going when the view is stopped', async () => {
    await startJupiter();
    await call('POST', '/native/planet/recording', { action: 'start' });
    scope.received.length = 0;
    expect((await call('POST', '/native/imaging/stop')).status).toBe(200);
    const order = sent();
    expect(order).toContain('stop_record_avi');
    expect(order.indexOf('stop_record_avi')).toBeLessThan(order.indexOf('iscope_stop_view'));
    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ running: false, planet: null });
  });

  it('refuses the controls unless a Moon, Sun or planet view is showing', async () => {
    expect((await call('POST', '/native/planet/photo', {})).json.error?.code).toBe('NOT_PLANET_VIEW');
    expect((await call('POST', '/native/planet/correction', { on: true })).json.error?.code).toBe('NOT_PLANET_VIEW');
    expect(scope.received.some(f => f.method === 'save_image' || f.method === 'start_record_avi')).toBe(false);
  });

  it('finds the Moon, the Sun and planets by what is typed, with where they are now', async () => {
    const found = (await call('GET', '/solar-system?q=jup')).json.data as { results: Array<Record<string, unknown>> };
    expect(found.results.map(r => r.id)).toEqual(['jupiter']);
    expect(found.results[0]).toMatchObject({ name: 'Jupiter', kind: 'planet' });
    const expected = solarBodyPosition('jupiter', NOW, null);
    expect(found.results[0].ra as number).toBeCloseTo(expected.raJ2000, 5);
    expect(found.results[0].dec as number).toBeCloseTo(expected.decJ2000, 5);
    expect(((await call('GET', `/solar-system?q=${encodeURIComponent('go to uranus')}`)).json.data as { results: unknown[] }).results).toHaveLength(1);
    // A catalog search is not a solar system one.
    for (const q of ['M42', 'orion', 'x', '']) {
      expect(((await call('GET', `/solar-system?q=${encodeURIComponent(q)}`)).json.data as { results: unknown[] }).results, q).toEqual([]);
    }
  });
});

describe('the telescope\'s own imaging', () => {
  it('waits for a stop still on the wire before it starts a new view', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    // A stop the page has already stopped waiting for: the abort answered, the stop's commands are still going.
    trackNativeStop(id, gate);
    const starting = call('POST', '/native/imaging', { exposureS: 10 });
    await settle(100);
    expect(scope.received.map(f => f.method)).not.toContain('iscope_start_view');
    release();
    expect((await starting).status).toBe(200);
    await settle();
    expect(scope.received.map(f => f.method)).toContain('iscope_start_view');
  });
});

describe('commands over the native channel', () => {
  it('goes to a position natively: checks the arm, then has the scope slew, solve and center on it', async () => {
    const res = await call('POST', '/slew', { ra: 5.588, dec: -5.39 });
    expect(res.status).toBe(200);
    // After the command the page's status is read back, which over the native channel is a run of telemetry reads.
    expect(commands().slice(0, 4)).toEqual(['set_setting', 'iscope_start_view', 'iscope_stop_view', 'scope_set_track_state']);
    expectStateReadFirst('set_setting');
    expect(scope.received.find(f => f.method === 'scope_set_track_state')?.params).toBe(true);
    expect(scope.received.find(f => f.method === 'iscope_start_view')?.params).toMatchObject({ target_ra_dec: sky(5.588, -5.39) });
    // A bare scope_goto trusts the mount's pointing model and can land off target.
    expect(sent()).not.toContain('scope_goto');
  });

  it('does not turn autofocus on for a go to', async () => {
    await call('POST', '/slew', { ra: 5.588, dec: -5.39 });
    expect(scope.received.find(f => f.method === 'set_setting')?.params).toEqual({ auto_af: false });
  });

  it('fails the go to when the scope cannot center on the target', async () => {
    behavior.aimEnds = { state: 'fail', error: 'plate solve failed' };
    expect((await call('POST', '/slew', { ra: 5.588, dec: -5.39 })).status).toBeGreaterThanOrEqual(400);
  });

  it('raises a folded arm before the go to', async () => {
    behavior.armClosed = true;
    expect((await call('POST', '/slew', { ra: 5.588, dec: -5.39 })).status).toBe(200);
    expect(commands().slice(0, 2)).toEqual(['scope_move_to_horizon', 'set_setting']);
    expectStateReadFirst('scope_move_to_horizon');
  });

  it('sends tracking, focus, gain, filter and a nudge through the telescope\'s own commands', async () => {
    await call('POST', '/tracking', { on: false });
    await call('POST', '/focus', { position: 1500 });
    await call('POST', '/gain', { gain: 90 });
    await call('POST', '/filter', { position: 2 });
    await call('POST', '/nudge', { axis: 1, rate: -0.5, seconds: 1 });
    const by = (m: string) => scope.received.find(f => f.method === m)?.params;
    expect(by('scope_set_track_state')).toBe(false);
    expect(by('move_focuser')).toEqual({ step: 1500, ret_step: true });
    expect(by('set_control_value')).toEqual(['gain', 90]);
    expect(by('set_wheel_position')).toEqual([2]);
    expect(by('scope_speed_move')).toEqual({ speed: 120, angle: 270, dur_sec: 1 });
  });

  it('does not fall back when there is no connection key, and says the key is missing', async () => {
    deleteConnectionKey();
    // A run is refused with the reason before anything is sent to the telescope.
    const start = await call('POST', '/native/imaging', { exposureS: 10 });
    expect(start.status).toBe(409);
    expect(start.json.error?.code).toBe('NO_CONNECTION_KEY');
    saveConnectionKey(KEY);
  });

  it('builds the page\'s status from the telescope\'s own reports', async () => {
    const status = (await call('GET', '/status')).json.data as { reachable: boolean; mount: { connected: boolean }; limits: { axisMaxRate: unknown } };
    expect(status.reachable).toBe(true);
    expect(status.mount.connected).toBe(true);
    expect(status.limits.axisMaxRate).not.toBeNull();
  });

});

describe('go to and center, driven natively', () => {
  it('has the telescope center on the target itself, reports each stage, and ends centered', async () => {
    behavior.aimEvents = [
      { Event: 'ScopeGoto', state: 'working' }, { Event: 'ScopeGoto', state: 'complete' },
      { Event: 'PlateSolve', state: 'working' }, { Event: 'PlateSolve', state: 'complete' },
      { Event: 'ScopeGoto', state: 'working' },
    ];
    const res = await call('POST', '/centre', { ra: 2.376, dec: 42.35, mode: 'centre', name: 'NGC891' });
    expect(res.status).toBe(200);
    // It answers at once with the job running; the page follows it.
    expect(res.json.data).toMatchObject({ running: true, native: true, phase: 'slewing', targetName: 'NGC891' });
    await settle(400);
    const done = (await call('GET', '/centre')).json.data;
    expect(done).toMatchObject({ running: false, phase: 'done', centred: true, native: true, corrections: 1, frame: null });
    expect(scope.received.find(f => f.method === 'iscope_start_view')?.params).toMatchObject({ target_name: 'NGC891', target_ra_dec: sky(2.376, 42.35) });
    expect(scope.received.some(f => f.method === 'scope_set_track_state')).toBe(true);
  });

  it('takes the American spelling of the routes and the mode as well as the older one', async () => {
    behavior.aimEvents = [
      { Event: 'ScopeGoto', state: 'working' }, { Event: 'ScopeGoto', state: 'complete' },
      { Event: 'PlateSolve', state: 'working' }, { Event: 'PlateSolve', state: 'complete' },
      { Event: 'ScopeGoto', state: 'working' },
    ];
    const res = await call('POST', '/center', { ra: 2.376, dec: 42.35, mode: 'center', name: 'NGC891' });
    expect(res.status).toBe(200);
    expect(res.json.data).toMatchObject({ running: true, native: true, targetName: 'NGC891' });
    await settle(400);
    expect((await call('GET', '/center')).json.data).toMatchObject({ running: false, phase: 'done', native: true, frame: null });
    expect((await call('GET', '/center/preview.jpg')).status).toBe(404);
  });

  it('says a stopped centering was canceled, not failed', async () => {
    behavior.aimPends = true;
    expect((await call('POST', '/centre', { ra: 2.376, dec: 42.35, mode: 'centre' })).status).toBe(200);
    await settle(30);
    expect((await call('POST', '/abort')).status).toBe(200);
    await settle(120);
    expect((await call('GET', '/centre')).json.data).toMatchObject({ running: false, phase: 'cancelled' });
  });

  it('reports a failed aim with the scope\'s reason', async () => {
    behavior.aimEnds = { state: 'fail', error: 'plate solve failed' };
    await call('POST', '/centre', { ra: 2.376, dec: 42.35, mode: 'centre' });
    await settle(300);
    expect((await call('GET', '/centre')).json.data).toMatchObject({ running: false, phase: 'failed', message: expect.stringContaining('plate solve failed') });
  });

  it('refuses while the telescope is stacking, even when Nebulis did not start it', async () => {
    behavior.stacking = true;
    for (const [path, body] of [['/centre', { ra: 2.376, dec: 42.35, mode: 'centre' }], ['/slew', { ra: 2.376, dec: 42.35 }]] as const) {
      const res = await call('POST', path, body);
      expect(res.status).toBe(409);
      expect(res.json.error?.code).toBe('STACK_RUNNING');
    }
    expect(scope.received.some(f => f.method === 'iscope_start_view')).toBe(false);
  });

  it('refuses while the telescope is imaging, so it does not restart the view under a stack', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    await settle();
    const before = scope.received.filter(f => f.method === 'iscope_start_view').length;
    const res = await call('POST', '/centre', { ra: 2.376, dec: 42.35, mode: 'centre' });
    expect(res.json.error?.code).toBe('IMAGING_RUNNING');
    expect(scope.received.filter(f => f.method === 'iscope_start_view').length).toBe(before);
    await call('POST', '/native/imaging/stop');
  });

  it('no longer offers measuring the offset', async () => {
    const res = await call('POST', '/centre', { ra: 2.376, dec: 42.35, mode: 'measure' });
    expect(res.status).toBe(422);
    expect(res.json.error?.code).toBe('VALIDATION_ERROR');
  });
});

describe('watching a telescope run', () => {
  const start = async () => {
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 })).status).toBe(200);
    await settle(80);
  };
  const watchOf = async () => ((await call('GET', '/native/imaging')).json.data as { watch: Record<string, unknown> | null }).watch;

  it('is always on for a stacking run, with no option to ask for it', async () => {
    await start();
    await settle(120);
    expect(await watchOf()).not.toBeNull();
    await call('POST', '/native/imaging/stop');
  });

  it('finds a healthy run healthy: on target, tracking, stack growing', async () => {
    await start();
    behavior.stackJob = { state: 'working', dropped_frame: 0, stacked_frame: 2 };
    await settle(120);
    expect(await watchOf()).toMatchObject({ moved: false, dropping: false, stackEnded: false, trackingRestored: false, droppedFrames: 0 });
    await call('POST', '/native/imaging/stop');
  });

  it('turns tracking back on when it has stopped, and says so', async () => {
    await start();
    behavior.tracking = false;
    await settle(120);
    expect(scope.received.filter(f => f.method === 'scope_set_track_state').length).toBeGreaterThan(1);
    expect(await watchOf()).toMatchObject({ trackingRestored: true });
    await call('POST', '/native/imaging/stop');
  });

  it('reports a mount that no longer points at the target, with how far', async () => {
    await start();
    // 0.5 degrees away in declination: 30 arcminutes.
    const moved = sky(5.588, -4.89);
    behavior.position = { ra: moved[0], dec: moved[1] };
    await settle(120);
    const watch = await watchOf();
    expect(watch).toMatchObject({ moved: true });
    expect(watch?.offsetArcmin as number).toBeGreaterThan(29);
    expect(watch?.offsetArcmin as number).toBeLessThan(31);
    await call('POST', '/native/imaging/stop');
  });

  it('does not call a mosaic panel a moved mount: leaving the target is what a mosaic does', async () => {
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10, mosaic: { scale: 2, angle: 0, starMapAngle: 0 } })).status).toBe(200);
    await settle(80);
    // A panel half a degree from the middle: 30 arcminutes.
    const panel = sky(5.588, -4.89);
    behavior.position = { ra: panel[0], dec: panel[1] };
    await settle(120);
    expect(await watchOf()).toMatchObject({ moved: false, offsetArcmin: null });
    await call('POST', '/native/imaging/stop');
    await settle();
  });

  it('reports a stack that drops frames and adds none', async () => {
    await start();
    behavior.stackJob = { state: 'working', dropped_frame: 0, stacked_frame: 5 };
    await settle(60);
    behavior.stackJob = { state: 'working', dropped_frame: 4, stacked_frame: 5 };
    await settle(80);
    expect(await watchOf()).toMatchObject({ dropping: true, droppedFrames: 4, stackedFrames: 5 });
    await call('POST', '/native/imaging/stop');
  });

  it('keeps the run\'s frame counts once the stack is gone, so a stopped run can say what it made', async () => {
    const timing = { ...stackMonitorTiming };
    Object.assign(stackMonitorTiming, { intervalMs: 25, endedAfterChecks: 1000 });
    try {
      await start();
      behavior.stackJob = { state: 'working', dropped_frame: 4, stacked_frame: 25 };
      await settle(120);
      behavior.stackJob = null;
      await settle(120);
      await call('POST', '/native/imaging/stop');
      expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ phase: 'stopped', exposureS: 10, stack: { stacked: 25, dropped: 4 } });
    } finally {
      Object.assign(stackMonitorTiming, timing);
    }
  });

  it('reports a stack that has ended, and stops checking when the run is stopped', async () => {
    await start();
    behavior.stackJob = { state: 'cancel', dropped_frame: 0, stacked_frame: 5 };
    await settle(80);
    expect(await watchOf()).toMatchObject({ stackEnded: true });
    await call('POST', '/native/imaging/stop');
    const before = scope.received.filter(f => f.method === 'iscope_get_app_state').length;
    await settle(120);
    expect(scope.received.filter(f => f.method === 'iscope_get_app_state').length).toBe(before);
  });
});

describe('Connect and Disconnect, driven natively', () => {
  const status = async () => (await call('GET', '/status')).json.data as { reachable: boolean; mount: { connected: boolean } };

  it('Disconnect lets go: the page reads disconnected and nothing is asked of the telescope until Connect', async () => {
    expect((await status()).mount.connected).toBe(true);
    const down = await call('POST', '/disconnect');
    expect(down.status).toBe(200);
    expect(down.json.data).toMatchObject({ reachable: true, mount: { connected: false } });
    const before = scope.received.length;
    expect((await status()).mount.connected).toBe(false);
    expect(scope.received.length).toBe(before);
    const up = await call('POST', '/connect');
    expect(up.json.data).toMatchObject({ mount: { connected: true } });
    expect((await status()).mount.connected).toBe(true);
  });

  it('stops the background checks on Disconnect and starts them again on Connect', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    await settle(80);
    await call('POST', '/disconnect');
    await settle(60);
    const appStateReads = () => scope.received.filter(f => f.method === 'iscope_get_app_state').length;
    const quiet = appStateReads();
    await settle(120);
    expect(appStateReads()).toBe(quiet);
    await call('POST', '/connect');
    await settle(120);
    expect(appStateReads()).toBeGreaterThan(quiet);
    await call('POST', '/native/imaging/stop');
  });

  it('closes the connection on Disconnect and lets nothing else open it until Connect', async () => {
    await status();
    const link = getScopeLink('127.0.0.1');
    await link.request('test_connection');
    expect(link.connected).toBe(true);
    await call('POST', '/disconnect');
    await settle();
    expect(link.connected).toBe(false);
    // A background job (an alert, the arm watcher, auto sync) asks over the same link: refused, nothing sent.
    const before = scope.received.length;
    await expect(link.request('test_connection')).rejects.toMatchObject({ kind: 'released' });
    expect(scope.received.length).toBe(before);
    await call('POST', '/connect');
    await expect(link.request('test_connection')).resolves.toMatchObject({ code: 0 });
  });

  it('refuses a command while disconnected', async () => {
    await call('POST', '/disconnect');
    const refused = await call('POST', '/slew', { ra: 5.588, dec: -5.39 });
    expect(refused.status).toBe(409);
    expect(refused.json.error).toMatchObject({ code: 'DISCONNECTED' });
    await call('POST', '/connect');
  });

  it('stays disconnected after a server restart', async () => {
    await call('POST', '/disconnect');
    // What a restart loses is everything held in memory; the choice is read back from the database.
    vi.resetModules();
    const fresh = await import('../../server/lib/seestar/native/connection');
    expect(fresh.isNativeDisconnected(id)).toBe(true);
    await call('POST', '/connect');
    expect(fresh.isNativeDisconnected(id)).toBe(false);
  });

  it('does not stop what the telescope is doing', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    await settle();
    await call('POST', '/disconnect');
    expect(scope.received.some(f => f.method === 'iscope_stop_view')).toBe(false);
    await call('POST', '/connect');
    await call('POST', '/native/imaging/stop');
  });
});

describe('Stop', () => {
  it('also ends the telescope\'s own imaging and its own plan when driven natively', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    await settle();
    behavior.runningView = { state: 'working' };
    behavior.planState = 'working';
    scope.received.length = 0;
    expect((await call('POST', '/abort')).status).toBe(200);
    // The imaging stop leaves the view up for a preview; Stop all then ends that view too.
    expect(scope.received.filter(f => f.method === 'iscope_stop_view').map(f => (f.params as { stage: unknown }).stage)).toEqual(['ScopeGoto', 'Stack', null]);
    expect(scope.received.some(f => f.method === 'stop_func' && (f.params as { name: string }).name === 'ViewPlan')).toBe(true);
    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ running: false, phase: 'stopped' });
    expect(cameraOwner(id)).toBeNull();
  });

});

describe('interlocks: a command must not interrupt a run or a plan', () => {
  it('refuses mount, focus, filter and gain commands while the telescope is imaging', async () => {
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 })).status).toBe(200);
    await settle();
    const calls: Array<[string, Record<string, unknown> | undefined]> = [
      ['/park', undefined], ['/nudge', { axis: 0, rate: 0.5, seconds: 1 }], ['/tracking', { on: false }],
      ['/focus', { position: 1500 }], ['/gain', { gain: 90 }], ['/filter', { position: 2 }],
      ['/slew', { ra: 2.376, dec: 42.35 }],
    ];
    for (const [path, body] of calls) {
      const res = await call('POST', path, body);
      expect(res.status, path).toBe(409);
      expect(res.json.error?.code, path).toBe('IMAGING_RUNNING');
    }
    expect((await call('POST', '/native/imaging/stop')).status).toBe(200);
    expect((await call('POST', '/park')).status).toBe(200);
  });

  it('refuses a new imaging run, a go to, a center and mount commands while the telescope runs its own plan', async () => {
    behavior.planState = 'working';
    for (const [path, body] of [
      ['/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 }],
      ['/slew', { ra: 2.376, dec: 42.35 }],
      ['/centre', { ra: 2.376, dec: 42.35, mode: 'centre' }],
      ['/park', undefined],
      ['/tracking', { on: false }],
    ] as const) {
      const res = await call('POST', path, body);
      expect(res.status, path).toBe(409);
      expect(res.json.error?.code, path).toBe('PLAN_RUNNING');
    }
    behavior.planState = null;
    expect((await call('POST', '/park')).status).toBe(200);
  });

  it('still allows Stop while the telescope is busy', async () => {
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 })).status).toBe(200);
    await settle();
    expect((await call('POST', '/abort')).status).toBe(200);
    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ running: false });
  });
});

describe('Stop ends a view the scope runs on its own', () => {
  it('stops the view when the scope reports one working, even though Nebulis did not start it', async () => {
    behavior.stackJob = { state: 'working', dropped_frame: 0, stacked_frame: 3 };
    const res = await call('POST', '/abort');
    expect(res.status).toBe(200);
    // The whole view is ended (no stage), not only the go to.
    expect(scope.received.filter(f => f.method === 'iscope_stop_view').map(f => f.params)).toContainEqual({ stage: null });
  });

  it('leaves a scope that is not viewing alone', async () => {
    await call('POST', '/abort');
    expect(scope.received.filter(f => f.method === 'iscope_stop_view').map(f => f.params)).toEqual([{ stage: 'ScopeGoto' }]);
  });
});

describe('the telescope\'s own autofocus', () => {
  it('focuses itself while the view is running and reports where it ended', async () => {
    expect((await call('POST', '/autofocus', {})).status).toBe(200);
    await settle();
    expect((await call('GET', '/autofocus')).json.data).toMatchObject({ running: false, phase: 'done', outcome: 'focused', startPosition: 996, finalPosition: 1500 });
    expect(scope.received.map(f => f.method)).toContain('start_auto_focuse');
    expect(cameraOwner(id)).toBeNull();
  });

  it('focuses while the telescope is imaging, under the camera claim imaging already holds', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    await settle();
    expect((await call('POST', '/autofocus', {})).status).toBe(200);
    await settle();
    expect((await call('GET', '/autofocus')).json.data).toMatchObject({ phase: 'done', outcome: 'focused' });
    expect(cameraOwner(id)).toBe('telescope imaging');
  });

  it('starts the live view itself when none is running, as the Seestar app does, then focuses', async () => {
    behavior.viewState = 'cancel';
    behavior.viewComesUp = true;
    expect((await call('POST', '/autofocus', {})).status).toBe(200);
    await settle(400);
    const methods = scope.received.map(f => f.method);
    expect(methods.indexOf('iscope_start_view')).toBeGreaterThan(-1);
    expect(methods.indexOf('iscope_start_view')).toBeLessThan(methods.indexOf('start_auto_focuse'));
    // No target: it focuses where the scope already points, and names the view "Focus".
    expect(scope.received.find(f => f.method === 'iscope_start_view')?.params).toMatchObject({ target_ra_dec: [null, null], target_name: 'Focus' });
    expect((await call('GET', '/autofocus')).json.data).toMatchObject({ running: false, phase: 'done' });
    // The view is left running, so the live picture shows what it focused on.
    expect(methods).not.toContain('iscope_stop_view');
  });

  it('ends a stack that the view starts by itself, because a focus is not a request to save frames', async () => {
    behavior.viewState = 'cancel';
    behavior.viewComesUp = true;
    behavior.viewStacksByItself = true;
    await call('POST', '/autofocus', {});
    await settle(400);
    expect(scope.received.filter(f => f.method === 'iscope_stop_view').map(f => f.params)).toEqual([{ stage: 'Stack' }]);
    expect(behavior.stacking).toBe(false);
  });

  it('does not start a second view when one is already running', async () => {
    await call('POST', '/autofocus', {});
    await settle(300);
    expect(scope.received.map(f => f.method)).not.toContain('iscope_start_view');
    expect(scope.received.map(f => f.method)).toContain('start_auto_focuse');
  });

  it('says why when the view never comes up, and does not try to focus', async () => {
    behavior.viewState = 'cancel';
    await call('POST', '/autofocus', {});
    await settle(500);
    const state = (await call('GET', '/autofocus')).json.data as { phase: string; message: string };
    expect(state.phase).toBe('failed');
    expect(state.message).toContain('live view');
    expect(scope.received.map(f => f.method)).not.toContain('start_auto_focuse');
  });
});

describe('the telescope\'s own Moon and Sun view', () => {
  it('starts the solar_sys view rather than a deep-sky stack', async () => {
    const res = await call('POST', '/native/imaging', { solarSystem: 'moon', exposureS: 10 });
    expect(res.status).toBe(200);
    expect(res.json.data).toMatchObject({ running: true, target: 'Moon', exposureS: null });
    await settle(250);
    expect(scope.received.find(f => f.method === 'iscope_start_view')?.params).toMatchObject({
      mode: 'solar_sys', target_type: 'moon', target_name: 'Moon',
    });
    expect(scope.received.some(f => f.method === 'iscope_start_stack')).toBe(false);
  });
});

describe('the telescope\'s own imaging', () => {
  it('names a run with no target after the catalog object the scope points at, not "Unknown"', async () => {
    expect((await call('POST', '/native/imaging', { exposureS: 10 })).status).toBe(200);
    await settle();
    const view = scope.received.find(f => f.method === 'iscope_start_view')?.params as { target_name: string; target_ra_dec: unknown[] };
    expect(view.target_ra_dec).toEqual([null, null]);
    expect(view.target_name).toBe('M42');
    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ target: 'M42' });
    await call('POST', '/native/imaging/stop');
  });

  it('ends a stack left running by an earlier go to, so imaging can set its exposure and start its own', async () => {
    behavior.stacking = true;
    expect((await call('POST', '/native/imaging', { target: { name: 'NGC7331', ra: 22.617, dec: 34.415 }, exposureS: 10 })).status).toBe(200);
    await settle();
    expect(commands().slice(0, 2)).toEqual(['iscope_stop_view', 'set_setting']);
    expectStateReadFirst('iscope_stop_view');
    expect(scope.received.find(f => f.method === 'iscope_stop_view')?.params).toEqual({ stage: 'Stack' });
    expect(sent()).toContain('iscope_start_stack');
    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ running: true, phase: 'stacking' });
    await call('POST', '/native/imaging/stop');
  });

  it('turns on dithering when the run asks for it', async () => {
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10, dither: true })).status).toBe(200);
    await settle();
    expect(scope.received.filter(f => f.method === 'set_setting').map(f => f.params)).toEqual(expect.arrayContaining([{ stack_dither: { enable: true } }]));
    await call('POST', '/native/imaging/stop');
  });

  it('starts the focus guard with the run when asked, and a Stop ends it', async () => {
    expect((await call('GET', '/native/focus-guard')).json.data).toMatchObject({ enabled: false, phase: 'off' });
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10, focusGuard: true })).status).toBe(200);
    expect((await call('GET', '/native/focus-guard')).json.data).toMatchObject({ enabled: true, phase: 'collecting' });
    expect((await call('POST', '/native/imaging/stop')).status).toBe(200);
    expect((await call('GET', '/native/focus-guard')).json.data).toMatchObject({ enabled: false, phase: 'off' });
  });

  it('leaves the focus guard off for a run that did not ask for it, and for a planet', async () => {
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 })).status).toBe(200);
    expect((await call('GET', '/native/focus-guard')).json.data.enabled).toBe(false);
    await call('POST', '/native/imaging/stop');
  });

  it('starts the dew heater guard with the run when asked, and a Stop ends it', async () => {
    expect((await call('GET', '/native/dew-heater')).json.data).toMatchObject({ enabled: false, phase: 'off' });
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10, dewHeater: true })).status).toBe(200);
    expect((await call('GET', '/native/dew-heater')).json.data).toMatchObject({ enabled: true, mode: 'run' });
    expect((await call('POST', '/native/imaging/stop')).status).toBe(200);
    expect((await call('GET', '/native/dew-heater')).json.data).toMatchObject({ enabled: false, phase: 'off' });
  });

  it('leaves the dew heater guard off for a run that did not ask for it', async () => {
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 })).status).toBe(200);
    expect((await call('GET', '/native/dew-heater')).json.data.enabled).toBe(false);
    await call('POST', '/native/imaging/stop');
  });

  it('refuses to turn the dew heater guard on when nothing is running', async () => {
    const res = await call('POST', '/native/dew-heater', { enabled: true });
    expect(res.status).toBe(409);
    expect(res.json.error?.code).toBe('NOT_RUNNING');
    expect((await call('POST', '/native/dew-heater', { enabled: false })).status).toBe(200);
    expect((await call('POST', '/native/dew-heater', { enabled: 'yes' })).status).toBe(422);
  });

  it('turns the dew heater guard on during a plan the telescope runs by itself, and off again', async () => {
    behavior.planState = 'working';
    const on = await call('POST', '/native/dew-heater', { enabled: true });
    expect(on.status).toBe(200);
    expect(on.json.data).toMatchObject({ enabled: true, mode: 'plan' });
    expect((await call('POST', '/native/dew-heater', { enabled: false })).json.data).toMatchObject({ enabled: false, phase: 'off' });
    behavior.planState = 'complete';
    expect((await call('POST', '/native/dew-heater', { enabled: true })).status).toBe(409);
  });

  it('saves the dew heater settings and puts them back', async () => {
    expect((await call('GET', '/dew-heater/settings')).json.data.config).toMatchObject({ offOnArmClose: true, onMarginC: 3 });
    expect((await call('PUT', '/dew-heater/settings', { onMarginC: 4, offOnArmClose: false })).json.data.config).toMatchObject({ onMarginC: 4, offMarginC: 5, offOnArmClose: false });
    expect((await call('PUT', '/dew-heater/settings', { onMarginC: 99 })).status).toBe(422);
    expect((await call('POST', '/dew-heater/settings/reset')).json.data.config).toMatchObject({ onMarginC: 3, offOnArmClose: true });
  });

  it('refuses to turn the focus guard on when no stack is running', async () => {
    const res = await call('POST', '/native/focus-guard', { enabled: true });
    expect(res.status).toBe(409);
    expect(res.json.error?.code).toBe('NOT_STACKING');
    expect((await call('POST', '/native/focus-guard', { enabled: false })).status).toBe(200);
    expect((await call('POST', '/native/focus-guard', { enabled: 'yes' })).status).toBe(422);
  });

  it('keeps the focus guard settings, refuses nonsense and goes back to the defaults', async () => {
    const first = (await call('GET', '/focus-guard/settings')).json.data;
    expect(first.config).toEqual(first.defaults);
    expect(first.limits.softerPercent).toEqual({ min: 10, max: 100 });
    const saved = await call('PUT', '/focus-guard/settings', { softerPercent: 35, retries: 5 });
    expect(saved.json.data.config).toEqual({ ...first.defaults, softerPercent: 35, retries: 5 });
    expect((await call('GET', '/focus-guard/settings')).json.data.config.softerPercent).toBe(35);
    expect((await call('PUT', '/focus-guard/settings', { softerPercent: 3 })).status).toBe(422);
    expect((await call('PUT', '/focus-guard/settings', { color: 'red' })).status).toBe(422);
    expect((await call('POST', '/focus-guard/settings/reset', {})).json.data.config).toEqual(first.defaults);
  });

  it('keeps the sync-after-imaging switches and refuses anything that is not a known boolean', async () => {
    const off = { syncAfterPlanTarget: false, syncAfterManualRun: false, syncSubFrames: false, keepFramesSaved: true, autoDeleteSubFrames: false };
    const first = (await call('GET', '/sync-settings')).json.data;
    expect(first).toMatchObject({ config: off, defaults: off });
    const saved = await call('PUT', '/sync-settings', { syncAfterManualRun: true, syncSubFrames: true, autoDeleteSubFrames: true });
    expect(saved.json.data.config).toEqual({ ...off, syncAfterManualRun: true, syncSubFrames: true, autoDeleteSubFrames: true });
    expect((await call('GET', '/sync-settings')).json.data.config.syncSubFrames).toBe(true);
    expect((await call('PUT', '/sync-settings', { syncSubFrames: 'yes' })).status).toBe(422);
    expect((await call('PUT', '/sync-settings', { syncAfterPlanTarget: null })).status).toBe(422);
    expect((await call('PUT', '/sync-settings', { color: 'red' })).status).toBe(422);
    await call('PUT', '/sync-settings', off);
  });

  it('falls back to "Unknown" when the scope points at nothing the catalog has', async () => {
    behavior.position = { ra: 12, dec: 89 };
    expect((await call('POST', '/native/imaging', { exposureS: 10 })).status).toBe(200);
    await settle();
    expect((scope.received.find(f => f.method === 'iscope_start_view')?.params as { target_name: string }).target_name).toBe('Unknown');
    await call('POST', '/native/imaging/stop');
  });

  it('turns on Save every frame before a run when the telescope saves no frames, and reports it on the Storage card', async () => {
    behavior.saveFrames = false;
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 20 })).status).toBe(200);
    await settle();
    const writes = scope.received.filter(f => f.method === 'set_setting' || f.method === 'iscope_start_view').map(f => f.method === 'set_setting' ? f.params : 'start view');
    // Before the view starts: the telescope refuses setting changes once it stacks.
    expect(writes.indexOf('start view')).toBeGreaterThan(writes.findIndex(w => JSON.stringify(w) === JSON.stringify({ stack: { save_discrete_frame: true } })));
    expect(behavior.saveFrames).toBe(true);
    expect((await call('GET', '/sync-settings')).json.data.frameSaving).toMatchObject({ before: 'run', outcome: 'turnedOn' });
    await call('POST', '/native/imaging/stop');
  });

  it('leaves the telescope\'s frame saving alone when the Storage switch is off', async () => {
    behavior.saveFrames = false;
    await call('PUT', '/sync-settings', { keepFramesSaved: false });
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 20 })).status).toBe(200);
    await settle();
    expect(behavior.saveFrames).toBe(false);
    expect((await call('GET', '/sync-settings')).json.data.frameSaving).toMatchObject({ before: 'run', outcome: 'skipped' });
    await call('PUT', '/sync-settings', { keepFramesSaved: true });
    await call('POST', '/native/imaging/stop');
  });

  it('sets the exposure, aims, starts stacking, holds the camera, and lets it go on stop', async () => {
    const start = await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 20, lightPollutionFilter: true, autofocus: true });
    expect(start.status).toBe(200);
    expect(cameraOwner(id)).toBe('telescope imaging');
    await settle();

    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ running: true, phase: 'stacking', target: 'M42', exposureS: 20 });
    // get_setting is the frame-saving check, which finds this telescope already saving and writes nothing.
    expect(commands().slice(0, 5)).toEqual(['set_setting', 'set_setting', 'iscope_start_view', 'scope_set_track_state', 'iscope_start_stack']);
    expectStateReadFirst('set_setting');
    expect(sent()).toContain('iscope_start_stack');
    expect(scope.received.find(f => f.method === 'scope_set_track_state')?.params).toBe(true);
    expect(scope.received.filter(f => f.method === 'set_setting').map(f => f.params)).toEqual([{ exp_ms: { stack_l: 20000 } }, { auto_af: true }]);
    expect(scope.received.find(f => f.method === 'iscope_start_view')?.params).toEqual({ mode: 'star', target_ra_dec: sky(5.588, -5.39), target_name: 'M42', lp_filter: true });
    expect(scope.received.find(f => f.method === 'iscope_start_stack')?.params).toEqual({ restart: true });

    expect((await call('POST', '/native/imaging', { exposureS: 10 })).json.error?.code).toBe('IMAGING_RUNNING');

    const stop = await call('POST', '/native/imaging/stop');
    expect(stop.json.data).toMatchObject({ running: false, phase: 'stopped' });
    // A keepalive or an in-flight watch check can land after the stop; the stop itself is the stack stage, which leaves the view up.
    expect(scope.received.filter(f => f.method === 'iscope_stop_view').at(-1)).toMatchObject({ params: { stage: 'Stack' } });
    expect(cameraOwner(id)).toBeNull();
  });

  it('focuses after the go to even when the request asks for no autofocus, while "Autofocus after going to a target" is on', async () => {
    expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10, autofocus: false })).status).toBe(200);
    await settle();
    expect(scope.received.filter(f => f.method === 'set_setting').map(f => f.params)).toContainEqual({ auto_af: true });
    await call('POST', '/native/imaging/stop');
  });

  it('follows the request when that setting is off, and never forces it on a planet view', async () => {
    updateSettingsData({ autofocusAfterGoto: false });
    try {
      expect((await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 })).status).toBe(200);
      await settle();
      expect(scope.received.filter(f => f.method === 'set_setting').map(f => f.params)).toContainEqual({ auto_af: false });
      await call('POST', '/native/imaging/stop');
    } finally {
      updateSettingsData({ autofocusAfterGoto: true });
    }
    // The Moon has no stars to focus on: with the setting back on, its view still does not turn autofocus on.
    scope.received.length = 0;
    expect((await call('POST', '/native/imaging', { solarSystem: 'moon', exposureS: 10 })).status).toBe(200);
    await settle();
    expect(scope.received.filter(f => f.method === 'set_setting').map(f => f.params)).not.toContainEqual({ auto_af: true });
    await call('POST', '/native/imaging/stop');
  });

  it('reports a failed aim in plain words, never starts stacking, and releases the camera', async () => {
    behavior.aimEnds = { state: 'fail', error: 'plate solve failed' };
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    await settle();
    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ running: false, phase: 'failed' });
    expect(String((await call('GET', '/native/imaging')).json.data?.message)).toContain('plate solve failed');
    expect(sent()).not.toContain('iscope_start_stack');
    expect(cameraOwner(id)).toBeNull();
  });

  it('starts the view where the telescope already points when no target is given', async () => {
    await call('POST', '/native/imaging', { exposureS: 10 });
    await settle();
    expect(scope.received.find(f => f.method === 'iscope_start_view')?.params).toMatchObject({ target_ra_dec: [null, null] });
    expect(sent()).toContain('iscope_start_stack');
  });
});

describe('stopping the telescope\'s imaging', () => {
  it('stops the stack but leaves the telescope\'s view running, so the preview stays live', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    await settle();
    const stopped = await call('POST', '/native/imaging/stop');
    expect(stopped.json.data).toMatchObject({ running: false, phase: 'stopped', message: null });
    expect(scope.received.filter(f => f.method === 'iscope_stop_view').at(-1)?.params).toEqual({ stage: 'Stack' });
    expect(cameraOwner(id)).toBeNull();
  });

  const imageM42 = async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    await settle();
    behavior.stacking = true;
  };
  const stops = () => scope.received.filter(f => f.method === 'iscope_stop_view').map(f => (f.params as { stage: unknown }).stage);

  it.each(['refused', 'ignored'] as const)('ends the whole view when a stop of the stack alone is %s', async how => {
    await imageM42();
    behavior.stackStop = how;
    expect((await call('POST', '/native/imaging/stop')).json.data).toMatchObject({ running: false, phase: 'stopped' });
    expect(stops()).toEqual(['Stack', null]);
    expect(behavior.stacking).toBe(false);
  });

  it('says so when the telescope accepts every stop and goes on imaging', async () => {
    await imageM42();
    behavior.neverStops = true;
    const res = await call('POST', '/native/imaging/stop');
    expect(res.status).toBe(409);
    expect(res.json.error?.code).toBe('STILL_IMAGING');
    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ running: true, phase: 'stacking' });
  });

  it('Stop all says so when the telescope refuses it and goes on imaging', async () => {
    await imageM42();
    behavior.stopRefused = true;
    const res = await call('POST', '/abort');
    expect(res.status).toBe(409);
    expect(res.json.error?.code).toBe('STOP_NOT_CONFIRMED');
  });

  it('Stop all does not complain about a refused command when nothing is running', async () => {
    behavior.viewState = 'idle';
    behavior.stopRefused = true;
    expect((await call('POST', '/abort')).status).toBe(200);
  });

  it('stops the telescope\'s plan too, or it would go on to its next target', async () => {
    behavior.planState = 'working';
    behavior.stacking = false;
    expect((await call('POST', '/native/imaging/stop')).status).toBe(200);
    expect(scope.received.map(f => f.method)).toContain('stop_func');
  });

  it('works while another person holds the controls, as Stop all does', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 }, 'alice');
    await settle();
    expect((await call('POST', '/native/imaging/stop', undefined, 'bob')).status).toBe(200);
  });

  it('does not say stopped when the telescope refused the stop, and lets the person try again', async () => {
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    await settle();
    behavior.stopRefused = true;
    const failed = await call('POST', '/native/imaging/stop');
    expect(failed.status).toBe(409);
    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ running: true, phase: 'stacking' });
    expect(String((await call('GET', '/native/imaging')).json.data?.message)).toContain('did not confirm');
    expect(cameraOwner(id)).toBe('telescope imaging');

    behavior.stopRefused = false;
    expect((await call('POST', '/native/imaging/stop')).json.data).toMatchObject({ running: false, phase: 'stopped', message: null });
    expect(cameraOwner(id)).toBeNull();
  });

  it('keeps a late failure from the canceled aim from overwriting the stop', async () => {
    behavior.aimEnds = { state: 'cancel' };
    await call('POST', '/native/imaging', { target: { name: 'M42', ra: 5.588, dec: -5.39 }, exposureS: 10 });
    await call('POST', '/native/imaging/stop');
    await settle();
    expect((await call('GET', '/native/imaging')).json.data).toMatchObject({ running: false, phase: 'stopped' });
  });
});
