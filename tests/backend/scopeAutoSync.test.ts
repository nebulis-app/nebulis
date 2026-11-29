import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanTargetStatus, PlanView } from '../../server/lib/seestar/native/planView';
import {
  PLAN_TARGET_RETRY_LIMIT, ScopeAutoSync, completedSince, manualRunEnded, snapshotOf, type AutoSyncDeps, type RunSnapshot, type SyncOutcome,
} from '../../server/lib/seestar/scopeAutoSync';
import { SCOPE_SYNC_DEFAULTS, type ScopeSyncConfig } from '../../server/lib/seestar/scopeSyncConfig';

const view = (date: string, targets: Array<[string, PlanTargetStatus]>): PlanView => ({
  name: 'Night', date, autofocus: false, goHomeWhenDone: false, currentIndex: null,
  targets: targets.map(([name, status], index) => ({
    index, name, objectId: null, status, firmwareState: null, lightPollutionFilter: false, startMinute: null, durationMinutes: null,
    stackedFrames: null, integrationSeconds: null, altitudeNow: null, rising: null,
  })),
});

const run = (running: boolean, phase: RunSnapshot['phase'], target: string | null = 'M81'): RunSnapshot => ({ running, phase, target });

describe('completedSince', () => {
  const D = '2026.11.18';
  it('names nothing on the first look and notes the slots', () => {
    const r = completedSince(null, view(D, [['M31', 'done'], ['M42', 'now']]));
    expect(r.names).toEqual([]);
    expect(r.snapshot.slots).toEqual([{ key: 'M31', done: true }, { key: 'M42', done: false }]);
  });

  it('names a slot that completed since the last look', () => {
    const prev = snapshotOf(view(D, [['M31', 'done'], ['M42', 'now']]));
    expect(completedSince(prev, view(D, [['M31', 'done'], ['M42', 'done']])).names).toEqual(['M42']);
  });

  it('names an object again when its second visit completes', () => {
    const slots = (a: PlanTargetStatus, b: PlanTargetStatus, c: PlanTargetStatus): Array<[string, PlanTargetStatus]> => [['M31', a], ['M42', b], ['M31', c]];
    let snap = snapshotOf(view(D, slots('now', 'next', 'next')));
    const first = completedSince(snap, view(D, slots('done', 'now', 'next')));
    expect(first.names).toEqual(['M31']);
    snap = first.snapshot;
    snap = completedSince(snap, view(D, slots('done', 'done', 'now'))).snapshot;
    expect(completedSince(snap, view(D, slots('done', 'done', 'done'))).names).toEqual(['M31']);
  });

  it('names an object once when two visits complete between the same two reads', () => {
    const prev = snapshotOf(view(D, [['M31', 'now'], ['M31', 'next']]));
    expect(completedSince(prev, view(D, [['M31', 'done'], ['M31', 'done']])).names).toEqual(['M31']);
  });

  it('looks fresh when the slot list changed, as after a focus guard resend', () => {
    const prev = snapshotOf(view(D, [['M31', 'now'], ['M42', 'next'], ['M45', 'next']]));
    const r = completedSince(prev, view(D, [['M31', 'now'], ['M42', 'next']]));
    expect(r.names).toEqual([]);
    expect(r.snapshot.slots).toHaveLength(2);
    expect(completedSince(prev, view('2026.11.19', [['M31', 'done'], ['M42', 'next'], ['M45', 'next']])).names).toEqual([]);
  });

  it('never names a slot that is skipped, up next or imaging', () => {
    const prev = snapshotOf(view(D, [['M31', 'now'], ['M42', 'next'], ['M45', 'next']]));
    expect(completedSince(prev, view(D, [['M31', 'skipped'], ['M42', 'next'], ['M45', 'now']])).names).toEqual([]);
  });
});

describe('manualRunEnded', () => {
  const was = run(true, 'stacking');
  it('names the target when the run was stopped or the telescope ended it', () => {
    expect(manualRunEnded(was, run(false, 'stopped'), 'off')).toBe('M81');
    expect(manualRunEnded(was, run(false, 'ended'), 'off')).toBe('M81');
  });
  it('does not for a failed run, a run that still goes, or no earlier run', () => {
    expect(manualRunEnded(was, run(false, 'failed'), 'off')).toBeNull();
    expect(manualRunEnded(was, run(true, 'stacking'), 'off')).toBeNull();
    expect(manualRunEnded(null, run(false, 'stopped'), 'off')).toBeNull();
    expect(manualRunEnded(run(false, 'stopped'), run(false, 'stopped'), 'off')).toBeNull();
  });
  it('does not while the focus guard is refocusing or waiting', () => {
    expect(manualRunEnded(was, run(false, 'stopped'), 'refocusing')).toBeNull();
    expect(manualRunEnded(was, run(false, 'stopped'), 'waiting')).toBeNull();
  });
  it('does not without a target', () => {
    expect(manualRunEnded(run(true, 'stacking', null), run(false, 'stopped', null), 'off')).toBeNull();
  });
});

describe('ScopeAutoSync', () => {
  let config: ScopeSyncConfig;
  let plan: PlanView | null;
  let current: RunSnapshot;
  let guard: string;
  let outcome: SyncOutcome;
  let clock: number;
  let sync: ReturnType<typeof vi.fn>;
  let planReads: ReturnType<typeof vi.fn>;
  let watcher: ScopeAutoSync;

  beforeEach(() => {
    config = { ...SCOPE_SYNC_DEFAULTS };
    plan = null;
    current = run(false, 'idle', null);
    guard = 'off';
    outcome = 'started';
    clock = 1_000_000;
    sync = vi.fn(async () => outcome);
    planReads = vi.fn(async () => plan);
    const deps: AutoSyncDeps = {
      scopes: () => [{ id: 't1', host: 'h' }],
      config: () => config,
      plan: planReads,
      run: () => current,
      guardPhase: () => guard,
      sync,
      now: () => clock,
    };
    watcher = new ScopeAutoSync(deps);
  });

  const tick = async (advanceMs = 15_000) => { clock += advanceMs; await watcher.tick(); };

  it('syncs a plan target once, when it completes, and not again', async () => {
    config.syncAfterPlanTarget = true;
    plan = view('2026.11.18', [['M31', 'now'], ['M42', 'next']]);
    await tick(60_000);
    plan = view('2026.11.18', [['M31', 'done'], ['M42', 'now']]);
    await tick(60_000);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith('t1', 'M31', false);
    await tick(60_000);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('syncs the second visit of an object that appears twice', async () => {
    config.syncAfterPlanTarget = true;
    const slots = (a: PlanTargetStatus, b: PlanTargetStatus, c: PlanTargetStatus): Array<[string, PlanTargetStatus]> => [['M31', a], ['M42', b], ['M31', c]];
    plan = view('2026.11.18', slots('now', 'next', 'next'));
    await tick(60_000);
    plan = view('2026.11.18', slots('done', 'now', 'next'));
    await tick(60_000);
    plan = view('2026.11.18', slots('done', 'done', 'now'));
    await tick(60_000);
    plan = view('2026.11.18', slots('done', 'done', 'done'));
    await tick(60_000);
    expect(sync.mock.calls.map(c => c[1])).toEqual(['M31', 'M42', 'M31']);
  });

  it('does not sync targets that were already complete when it first looked', async () => {
    config.syncAfterPlanTarget = true;
    plan = view('2026.11.18', [['M31', 'done'], ['M42', 'now']]);
    await tick(60_000);
    expect(sync).not.toHaveBeenCalled();
  });

  it('does not sync a target that was stopped for a refocus, only once it completes in the resent plan', async () => {
    config.syncAfterPlanTarget = true;
    plan = view('2026.11.18', [['M31', 'now'], ['M42', 'next']]);
    await tick(60_000);
    plan = view('2026.11.18', [['M31', 'now'], ['M42', 'next']]); // stopped and resent: the same target is still imaging
    await tick(60_000);
    expect(sync).not.toHaveBeenCalled();
    plan = view('2026.11.18', [['M31', 'done'], ['M42', 'now']]);
    await tick(60_000);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('passes the sub-frame switch to both kinds of sync, whatever the telescope profile says', async () => {
    config = { syncAfterPlanTarget: true, syncAfterManualRun: true, syncSubFrames: true };
    plan = view('2026.11.18', [['M31', 'now']]);
    current = run(true, 'stacking');
    await tick(60_000);
    plan = view('2026.11.18', [['M31', 'done']]);
    current = run(false, 'stopped');
    await tick(60_000);
    await tick();
    expect(sync).toHaveBeenCalledWith('t1', 'M31', true);
    expect(sync).toHaveBeenCalledWith('t1', 'M81', true);
  });

  it('reads nothing and syncs nothing while the switches are off', async () => {
    plan = view('2026.11.18', [['M31', 'done']]);
    current = run(true, 'stacking');
    await tick(60_000);
    current = run(false, 'stopped');
    await tick();
    await tick();
    expect(planReads).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });

  it('reads the plan at most once a minute', async () => {
    config.syncAfterPlanTarget = true;
    plan = view('2026.11.18', [['M31', 'now']]);
    await tick(60_000);
    await tick(15_000);
    await tick(15_000);
    expect(planReads).toHaveBeenCalledTimes(1);
    await tick(30_000);
    expect(planReads).toHaveBeenCalledTimes(2);
  });

  it('syncs a manual stop on the tick after, once', async () => {
    config.syncAfterManualRun = true;
    current = run(true, 'stacking');
    await tick();
    current = run(false, 'stopped');
    await tick();
    expect(sync).not.toHaveBeenCalled();
    await tick();
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith('t1', 'M81', false);
    await tick();
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('does not sync a stop that the focus guard restarted', async () => {
    config.syncAfterManualRun = true;
    current = run(true, 'stacking');
    await tick();
    current = run(false, 'stopped');
    await tick();
    current = run(true, 'stacking');
    await tick();
    expect(sync).not.toHaveBeenCalled();
  });

  it('does not sync a stop made while the focus guard refocuses', async () => {
    config.syncAfterManualRun = true;
    current = run(true, 'stacking');
    await tick();
    guard = 'refocusing';
    current = run(false, 'stopped');
    await tick();
    await tick();
    expect(sync).not.toHaveBeenCalled();
  });

  it('retries a plan target that another import kept from starting, then settles once it starts', async () => {
    config = { ...SCOPE_SYNC_DEFAULTS, syncAfterPlanTarget: true };
    outcome = 'busy';
    plan = view('2026.11.18', [['M31', 'now']]);
    await tick(60_000);
    plan = view('2026.11.18', [['M31', 'done']]);
    await tick(60_000); // the completion is seen; the first attempt hits the busy lock
    expect(sync.mock.calls.filter(c => c[1] === 'M31')).toHaveLength(1);
    outcome = 'started';
    // Retried on a plain tick: the lock clears on the import's schedule, not the plan read's.
    await tick();
    expect(sync.mock.calls.filter(c => c[1] === 'M31')).toHaveLength(2);
    await tick();
    expect(sync.mock.calls.filter(c => c[1] === 'M31')).toHaveLength(2); // started -> not queued again
  });

  it('gives up on a plan target that stays busy, leaving it to the scheduled import', async () => {
    config = { ...SCOPE_SYNC_DEFAULTS, syncAfterPlanTarget: true };
    outcome = 'busy';
    plan = view('2026.11.18', [['M31', 'now']]);
    await tick(60_000);
    plan = view('2026.11.18', [['M31', 'done']]);
    await tick(60_000);
    for (let i = 1; i < PLAN_TARGET_RETRY_LIMIT; i++) await tick();
    const attempts = sync.mock.calls.filter(c => c[1] === 'M31').length;
    expect(attempts).toBe(PLAN_TARGET_RETRY_LIMIT);
    await tick();
    await tick();
    expect(sync.mock.calls.filter(c => c[1] === 'M31')).toHaveLength(PLAN_TARGET_RETRY_LIMIT);
  });

  it('retries a manual stop too when another import holds the lock', async () => {
    config = { ...SCOPE_SYNC_DEFAULTS, syncAfterManualRun: true };
    outcome = 'busy';
    current = run(true, 'stacking');
    await tick();
    current = run(false, 'stopped');
    await tick();
    await tick(); // believed on this tick, first attempt is busy
    outcome = 'started';
    await tick();
    expect(sync.mock.calls.filter(c => c[1] === 'M81').length).toBeGreaterThanOrEqual(2);
  });

  it('keeps going when a telescope read or a sync throws', async () => {
    config.syncAfterPlanTarget = true;
    planReads.mockRejectedValueOnce(new Error('unreachable'));
    await expect(tick(60_000)).resolves.toBeUndefined();
  });
});
