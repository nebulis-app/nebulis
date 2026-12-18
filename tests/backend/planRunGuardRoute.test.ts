import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const startFocusGuard = vi.hoisted(() => vi.fn());
const stopFocusGuard = vi.hoisted(() => vi.fn());
const startDewHeater = vi.hoisted(() => vi.fn());
const stopDewHeater = vi.hoisted(() => vi.fn());
const sendFirmwarePlan = vi.hoisted(() => vi.fn());
const stopFirmwarePlan = vi.hoisted(() => vi.fn());
const evaluatePreflight = vi.hoisted(() => vi.fn());
const ensureFramesSaved = vi.hoisted(() => vi.fn());
const profile = vi.hoisted(() => ({ id: 'seestar-1', kind: 'seestar-s50', hostname: '192.0.2.10', name: 'Seestar' }));
const link = vi.hoisted(() => ({ tag: 'link' }));
const autofocusAfterGoto = vi.hoisted(() => ({ on: false }));

vi.mock('../../server/middleware/auth.js', () => ({ requireAdmin: (_req: unknown, _res: unknown, next: () => void) => next() }));
vi.mock('../../server/lib/telescopes.js', () => ({
  getProfileById: (id: string) => (id === profile.id ? profile : null),
  getSettingsData: () => ({ autofocusAfterGoto: autofocusAfterGoto.on }),
}));
vi.mock('../../server/lib/seestar/controlHost.js', () => ({ controlHostRefusal: () => null }));
vi.mock('../../server/lib/types/telescopeKind.js', () => ({ isSeestarKind: () => true }));
vi.mock('../../server/lib/seestar/planBlocks.js', () => ({ blocksFromSessions: () => [{ sessionId: 1, objectName: 'M81', startMs: 0, endMs: 1 }] }));
vi.mock('../../server/lib/plannedSessions.js', () => ({ idsRunnableOn: (ids: number[]) => ids }));
vi.mock('../../server/lib/seestar/planRunPreflight.js', () => ({ evaluatePreflight, gatherNativeEnvironment: async () => ({}) }));
vi.mock('../../server/lib/seestar/scopeLink.js', () => ({ getScopeLink: () => link, ScopeLinkError: class extends Error { kind = 'command'; } }));
vi.mock('../../server/lib/seestar/native/planHandoff.js', () => ({
  buildFirmwarePlan: () => ({ name: 'Nebulis plan', date: '2026.11.14', targets: [] }),
  isSamePlan: () => false,
  readRunningPlan: async () => null,
  sendFirmwarePlan,
  stopFirmwarePlan,
}));
vi.mock('../../server/lib/siteTimeZone.js', () => ({ activeSiteTimeZone: () => 'America/Chicago' }));
vi.mock('../../server/lib/observingSites.js', () => ({ getActiveSite: () => ({ latitude: 35.9, longitude: -86.8 }) }));
vi.mock('../../server/lib/seestar/native/planView.js', () => ({ describeFirmwarePlan: () => ({}) }));
vi.mock('../../server/lib/seestar/native/prefs.js', () => ({ hasConnectionKey: () => true }));
vi.mock('../../server/lib/seestar/focusGuard.js', () => ({ startFocusGuard, stopFocusGuard }));
vi.mock('../../server/lib/seestar/dewHeater.js', () => ({ startDewHeater, stopDewHeater }));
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
  autofocusAfterGoto.on = false;
  startFocusGuard.mockReset(); stopFocusGuard.mockReset(); startDewHeater.mockReset(); stopDewHeater.mockReset().mockResolvedValue({}); sendFirmwarePlan.mockReset(); stopFirmwarePlan.mockReset(); evaluatePreflight.mockReset();
  sendFirmwarePlan.mockResolvedValue({});
  stopFirmwarePlan.mockResolvedValue({});
  evaluatePreflight.mockReturnValue({ ok: true, items: [] });
  ensureFramesSaved.mockReset().mockResolvedValue({ outcome: 'alreadyOn' });
});

const send = (body: Record<string, unknown>) => fetch(`${base}/plan-runs/telescope-plan`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ telescopeId: profile.id, sessionIds: [1], ...body }),
});

describe('frame saving before a plan', () => {
  it('makes sure the telescope saves its frames before the plan is sent, and not for a blocked plan', async () => {
    await send({});
    expect(ensureFramesSaved).toHaveBeenCalledWith(profile.id, link, 'plan');
    expect(ensureFramesSaved.mock.invocationCallOrder[0]).toBeLessThan(sendFirmwarePlan.mock.invocationCallOrder[0]);
    ensureFramesSaved.mockClear();
    evaluatePreflight.mockReturnValue({ ok: false, items: [{ code: 'noKey', level: 'fail' }] });
    await send({});
    expect(ensureFramesSaved).not.toHaveBeenCalled();
  });
});

describe('autofocus on a plan sent to the telescope', () => {
  const focusFlag = () => (sendFirmwarePlan.mock.calls[0]?.[2] as { autofocusEachTarget: boolean }).autofocusEachTarget;

  it('focuses at every target while "Autofocus after going to a target" is on, even if the client sent no autofocus', async () => {
    autofocusAfterGoto.on = true;
    await send({});
    expect(focusFlag()).toBe(true);
  });

  it('follows the request once the setting is off', async () => {
    await send({ autofocus: false });
    expect(focusFlag()).toBe(false);
    sendFirmwarePlan.mockClear();
    await send({ autofocus: true });
    expect(focusFlag()).toBe(true);
  });
});

describe('sending a telescope plan with the focus guard', () => {
  it('starts the guard on the plan once the telescope has it, when asked', async () => {
    const res = await send({ focusGuard: true });
    expect(res.status).toBe(200);
    expect(startFocusGuard).toHaveBeenCalledTimes(1);
    expect(startFocusGuard).toHaveBeenCalledWith(profile.id, profile, link, 'plan');
    expect(sendFirmwarePlan.mock.invocationCallOrder[0]).toBeLessThan(startFocusGuard.mock.invocationCallOrder[0]);
  });

  it('does not start it unless asked', async () => {
    await send({});
    await send({ focusGuard: false });
    expect(sendFirmwarePlan).toHaveBeenCalledTimes(2);
    expect(startFocusGuard).not.toHaveBeenCalled();
  });

  it('does not start it when a check blocks the plan, since nothing was sent', async () => {
    evaluatePreflight.mockReturnValue({ ok: false, items: [{ code: 'notConnected', level: 'block' }] });
    const res = await send({ focusGuard: true });
    expect((await res.json()).data.sent).toBe(false);
    expect(sendFirmwarePlan).not.toHaveBeenCalled();
    expect(startFocusGuard).not.toHaveBeenCalled();
  });

  it('does not start it when the telescope refuses the plan', async () => {
    sendFirmwarePlan.mockRejectedValue(new Error('fail to operate'));
    await send({ focusGuard: true });
    expect(startFocusGuard).not.toHaveBeenCalled();
  });

  it('turns the guard off when the person stops the plan', async () => {
    const res = await fetch(`${base}/plan-runs/telescope-plan/${profile.id}/stop`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(stopFirmwarePlan).toHaveBeenCalledTimes(1);
    expect(stopFocusGuard).toHaveBeenCalledWith(profile.id);
  });
});

describe('sending a telescope plan with the dew heater guard', () => {
  it('starts the guard in plan mode once the telescope has the plan, when asked', async () => {
    expect((await send({ dewHeater: true })).status).toBe(200);
    // The mocked block ends at 1 ms: the guard is told when the plan is planned to end.
    expect(startDewHeater).toHaveBeenCalledWith(profile.id, link, 'plan', 1);
    expect(sendFirmwarePlan.mock.invocationCallOrder[0]).toBeLessThan(startDewHeater.mock.invocationCallOrder[0]);
  });

  it('does not start it unless asked, and ends an earlier plan guard', async () => {
    await send({});
    expect(startDewHeater).not.toHaveBeenCalled();
    expect(stopDewHeater).toHaveBeenCalledWith(profile.id);
  });

  it('does not start it when the plan is blocked or refused', async () => {
    evaluatePreflight.mockReturnValue({ ok: false, items: [{ code: 'notConnected', level: 'block' }] });
    await send({ dewHeater: true });
    evaluatePreflight.mockReturnValue({ ok: true, items: [] });
    sendFirmwarePlan.mockRejectedValue(new Error('fail to operate'));
    await send({ dewHeater: true });
    expect(startDewHeater).not.toHaveBeenCalled();
  });

  it('ends the guard when the person stops the plan', async () => {
    await fetch(`${base}/plan-runs/telescope-plan/${profile.id}/stop`, { method: 'POST' });
    expect(stopDewHeater).toHaveBeenCalledWith(profile.id);
  });
});
