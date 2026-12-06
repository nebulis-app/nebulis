import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import path from 'path';
import fs from 'fs';
import type { AddressInfo } from 'net';
import express from 'express';

const sendFirmwarePlan = vi.hoisted(() => vi.fn());
const evaluatePreflight = vi.hoisted(() => vi.fn());
const stopPreview = vi.hoisted(() => vi.fn());
const stopFocusGuard = vi.hoisted(() => vi.fn());
const startFocusGuard = vi.hoisted(() => vi.fn());
const stopDewHeater = vi.hoisted(() => vi.fn());
const setStackExposure = vi.hoisted(() => vi.fn());
const readRunningPlan = vi.hoisted(() => vi.fn());
const ensureFramesSaved = vi.hoisted(() => vi.fn());
const profile = vi.hoisted(() => ({ id: 'seestar-1', kind: 'seestar-s50', hostname: '192.0.2.10', name: 'Seestar' }));
const link = vi.hoisted(() => ({ tag: 'link' }));

vi.mock('../../server/middleware/auth.js', () => ({ requireAdmin: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('../../server/lib/telescopes.js', () => ({
  getProfileById: (id: string) => (id === profile.id ? profile : null),
  getSettingsData: () => ({ autofocusAfterGoto: false }),
}));
vi.mock('../../server/lib/seestar/controlHost.js', () => ({ controlHostRefusal: () => null }));
vi.mock('../../server/lib/types/telescopeKind.js', () => ({ isSeestarKind: () => true }));
vi.mock('../../server/lib/seestar/planRunPreflight.js', () => ({ evaluatePreflight, gatherNativeEnvironment: async () => ({}) }));
vi.mock('../../server/lib/seestar/scopeLink.js', () => ({ getScopeLink: () => link, ScopeLinkError: class extends Error { kind = 'command'; } }));
vi.mock('../../server/lib/seestar/native/planHandoff.js', () => ({
  buildFirmwarePlan: () => ({ name: 'Nebulis plan', date: '2026.11.14', targets: [] }),
  isSamePlan: () => false,
  readRunningPlan,
  sendFirmwarePlan,
  stopFirmwarePlan: vi.fn(),
}));
vi.mock('../../server/lib/seestar/native/previewView.js', () => ({ stopPreview }));
vi.mock('../../server/lib/seestar/native/commands.js', () => ({ setStackExposure }));
vi.mock('../../server/lib/siteTimeZone.js', () => ({ activeSiteTimeZone: () => 'America/Chicago' }));
vi.mock('../../server/lib/observingSites.js', () => ({ getActiveSite: () => ({ latitude: 35.9, longitude: -86.8 }) }));
vi.mock('../../server/lib/seestar/native/planView.js', () => ({ describeFirmwarePlan: () => ({}) }));
vi.mock('../../server/lib/seestar/native/prefs.js', () => ({ hasConnectionKey: () => true }));
vi.mock('../../server/lib/seestar/autofocusPolicy.js', () => ({ shouldAutofocus: (asked: boolean) => asked }));
vi.mock('../../server/lib/seestar/focusGuard.js', () => ({ startFocusGuard, stopFocusGuard }));
vi.mock('../../server/lib/seestar/dewHeater.js', () => ({ startDewHeater: vi.fn(), stopDewHeater }));
vi.mock('../../server/lib/seestar/native/frameSaving.js', () => ({ ensureFramesSaved }));

import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { planRunRouter } from '../../server/routes/planRun';

let server: http.Server;
let base = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use('/plan-runs', planRunRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

beforeEach(() => {
  sendFirmwarePlan.mockReset().mockResolvedValue({});
  evaluatePreflight.mockReset().mockReturnValue({ ok: true, items: [] });
  readRunningPlan.mockReset().mockResolvedValue(null);
  stopPreview.mockReset().mockResolvedValue(undefined);
  startFocusGuard.mockReset(); stopFocusGuard.mockReset(); stopDewHeater.mockReset().mockResolvedValue(undefined);
  setStackExposure.mockReset().mockResolvedValue({});
  ensureFramesSaved.mockReset().mockResolvedValue({ outcome: 'alreadyOn' });
});

const panel = (row: number, column: number, startMinute: number) => ({
  name: `NGC 7000 r${row}c${column}`,
  raHours: 20.9 + column * 0.01,
  decDegrees: 44.3 + row * 0.01,
  lightPollutionFilter: true,
  startMinute,
  durationMinutes: 30,
});

const send = (body: Record<string, unknown>) => fetch(`${base}/plan-runs/telescope-panel-plan`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ telescopeId: profile.id, date: '2026-11-22', panels: [panel(1, 1, 120), panel(1, 2, 150)], ...body }),
});

describe('POST /plan-runs/telescope-panel-plan', () => {
  it('sends every panel as its own target, in time order, with its own filter and length', async () => {
    const res = await send({ panels: [panel(1, 2, 150), panel(1, 1, 120)], autofocus: true, parkWhenDone: true });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.sent).toBe(true);
    const plan = sendFirmwarePlan.mock.calls[0][1];
    expect(plan.date).toBe('2026.11.22');
    expect(plan.targets.map((t: { name: string }) => t.name)).toEqual(['NGC 7000 r1c1', 'NGC 7000 r1c2']);
    expect(plan.targets.map((t: { startMinute: number }) => t.startMinute)).toEqual([120, 150]);
    expect(plan.targets[0]).toMatchObject({ lightPollutionFilter: true, durationMinutes: 30, targetId: 1_400_000_000 });
    expect(plan.targets[1].targetId).toBe(1_400_000_001);
    expect(sendFirmwarePlan.mock.calls[0][2]).toEqual({ autofocusEachTarget: true, goHomeWhenDone: true });
    expect(stopPreview).toHaveBeenCalledTimes(1);
    // A guard from an earlier plan does not carry on over this one.
    expect(stopFocusGuard).toHaveBeenCalledWith(profile.id);
    expect(stopDewHeater).toHaveBeenCalledWith(profile.id);
    expect(startFocusGuard).not.toHaveBeenCalled();
  });

  it('makes sure the telescope saves its frames after the exposure and before the plan, and only for a plan it sends', async () => {
    expect((await send({ exposureS: 30 })).status).toBe(200);
    expect(ensureFramesSaved).toHaveBeenCalledWith(profile.id, link, 'mosaic');
    expect(setStackExposure.mock.invocationCallOrder[0]).toBeLessThan(ensureFramesSaved.mock.invocationCallOrder[0]);
    expect(ensureFramesSaved.mock.invocationCallOrder[0]).toBeLessThan(sendFirmwarePlan.mock.invocationCallOrder[0]);
    ensureFramesSaved.mockClear();
    evaluatePreflight.mockReturnValue({ ok: false, items: [{ code: 'noKey', level: 'fail' }] });
    expect((await (await send({})).json()).data.sent).toBe(false);
    expect(ensureFramesSaved).not.toHaveBeenCalled();
  });

  it('sends the plan even when the frame saving could not be turned on', async () => {
    ensureFramesSaved.mockResolvedValue({ outcome: 'failed', detail: 'unexpected param' });
    expect((await (await send({})).json()).data.sent).toBe(true);
    expect(sendFirmwarePlan).toHaveBeenCalledTimes(1);
  });

  it('takes the same panel more than once', async () => {
    const res = await send({ panels: [panel(1, 1, 120), panel(1, 2, 150), panel(1, 1, 180)] });
    expect((await res.json()).data.sent).toBe(true);
    const targets = sendFirmwarePlan.mock.calls[0][1].targets;
    expect(targets.map((t: { name: string }) => t.name)).toEqual(['NGC 7000 r1c1', 'NGC 7000 r1c2', 'NGC 7000 r1c1']);
    expect(new Set(targets.map((t: { targetId: number }) => t.targetId)).size).toBe(3);
  });

  it('with a focus guard, sends no focus at each panel and starts the guard from the first panel', async () => {
    const res = await send({ autofocus: true, focusGuard: true });
    expect(res.status).toBe(200);
    expect(sendFirmwarePlan.mock.calls[0][2].autofocusEachTarget).toBe(false);
    expect(startFocusGuard).toHaveBeenCalledWith(profile.id, profile, link, 'plan', { startsAtMs: Date.parse('2026-11-22T08:00:00Z') });
    expect(stopFocusGuard.mock.invocationCallOrder[0]).toBeLessThan(startFocusGuard.mock.invocationCallOrder[0]);
  });

  it('takes a null focus guard as off', async () => {
    expect((await send({ focusGuard: null, autofocus: true })).status).toBe(200);
    expect(sendFirmwarePlan.mock.calls[0][2].autofocusEachTarget).toBe(true);
    expect(startFocusGuard).not.toHaveBeenCalled();
  });

  it('refuses a panel with no lightPollutionFilter', async () => {
    const missing: Record<string, unknown> = panel(1, 1, 120);
    delete missing.lightPollutionFilter;
    const res = await send({ panels: [missing] });
    expect(res.status).toBe(422);
    expect(sendFirmwarePlan).not.toHaveBeenCalled();
  });

  it('refuses an empty panel list, a timestamp where a date belongs, and a date that does not exist', async () => {
    expect((await send({ panels: [] })).status).toBe(422);
    expect((await send({ date: '2026-11-22T20:00:00Z' })).status).toBe(422);
    expect((await send({ date: '2026-02-30' })).status).toBe(422);
    expect((await send({ date: '2026-13-01' })).status).toBe(422);
    expect(sendFirmwarePlan).not.toHaveBeenCalled();
  });

  it('sets the telescope\'s exposure before it sends the plan, because a plan target carries none', async () => {
    const res = await send({ exposureS: 30 });
    expect(res.status).toBe(200);
    expect(setStackExposure).toHaveBeenCalledWith(link, 30);
    expect(setStackExposure.mock.invocationCallOrder[0]).toBeLessThan(sendFirmwarePlan.mock.invocationCallOrder[0]);
  });

  it('leaves the exposure alone when none is given, or when it is null', async () => {
    await send({});
    await send({ exposureS: null });
    expect(setStackExposure).not.toHaveBeenCalled();
    expect(sendFirmwarePlan).toHaveBeenCalledTimes(2);
  });

  it('does not touch the exposure when a pre-flight check refuses the plan', async () => {
    evaluatePreflight.mockReturnValue({ ok: false, items: [{ code: 'notConnected', level: 'block' }] });
    await send({ exposureS: 30 });
    expect(setStackExposure).not.toHaveBeenCalled();
  });

  it('does not send a plan the telescope could not be given the exposure for', async () => {
    setStackExposure.mockRejectedValue(new Error('refused'));
    const res = await send({ exposureS: 30 });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(sendFirmwarePlan).not.toHaveBeenCalled();
  });

  it('refuses an exposure that is not a whole number of seconds from 1 to 60', async () => {
    for (const exposureS of [0, 61, 2.5, '30']) expect((await send({ exposureS })).status).toBe(422);
    expect(setStackExposure).not.toHaveBeenCalled();
    expect(sendFirmwarePlan).not.toHaveBeenCalled();
  });

  it('does not send when a pre-flight check blocks, and reports it', async () => {
    evaluatePreflight.mockReturnValue({ ok: false, items: [{ code: 'notConnected', level: 'block' }] });
    const res = await send({});
    const body = await res.json();
    expect(body.data.sent).toBe(false);
    expect(body.data.preflight.items[0].code).toBe('notConnected');
    expect(sendFirmwarePlan).not.toHaveBeenCalled();
  });

  it('checks the panels as blocks at their real instants, so the altitude, Moon and storage checks see them', async () => {
    await send({});
    const blocks = evaluatePreflight.mock.calls[0][1];
    expect(blocks).toHaveLength(2);
    expect(blocks[0].objectName).toBe('NGC 7000 r1c1');
    expect(blocks[0].raHours).toBeCloseTo(20.91, 9);
    expect(blocks[0].decDeg).toBeCloseTo(44.31, 9);
    expect(blocks[0].band).toBe('narrowband');
    // 02:00 America/Chicago on 2026-11-22.
    expect(new Date(blocks[0].startMs).toISOString()).toBe('2026-11-22T08:00:00.000Z');
    expect(blocks[0].endMs - blocks[0].startMs).toBe(30 * 60_000);
  });
});

/**
 * The plan the Mac builds in direct mode (no server) and the one the server builds must be the same list. The golden is
 * produced by the Mac's own builder test (`MosaicPlanTests`), never written here.
 */
describe('the server and direct-mode builders agree', () => {
  const goldenPath = path.join(__dirname, '..', 'fixtures', 'mosaic', 'panel-plan.golden.json');

  it('builds the targets the Mac builder wrote', async () => {
    expect(fs.existsSync(goldenPath), `missing ${goldenPath}: run the Mac MosaicPlanTests with NEBULIS_WRITE_WIRE_FIXTURES=1`).toBe(true);
    const golden = JSON.parse(fs.readFileSync(goldenPath, 'utf8'));
    const { buildPanelFirmwarePlan } = await vi.importActual<typeof import('../../server/lib/seestar/panelPlan.js')>('../../server/lib/seestar/panelPlan.js');
    const plan = buildPanelFirmwarePlan(golden.panels, golden.date, golden.planName);
    expect(plan.targets).toEqual(golden.targets);
  });
});
