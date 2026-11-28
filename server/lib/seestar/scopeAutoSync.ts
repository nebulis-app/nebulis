/**
 * Copies an object from a telescope by itself after imaging, as Setup > Storage on the Control page asks (`scopeSyncConfig.ts`).
 *
 *  - A plan runs on the telescope, so a target counts as finished only when the firmware calls it `complete`. A target stopped for a
 *    refocus is not complete, and neither is one the focus guard stopped and sent again; it syncs when the resent plan completes it.
 *    Each visit syncs when its slot completes, so an object that appears twice in a plan syncs twice.
 *  - A manual run syncs when it is stopped or the telescope ends the stack, never when it fails. The focus guard stops a run and starts
 *    it again, so a stop is only believed when the run is still not running one tick later and the guard is not refocusing.
 *
 * It only reads, and calls `startObjectSync`, so every file still goes through the importer and the post-import pipeline.
 * Not yet run against a plan or a run on hardware.
 */
import { log } from '../logger.js';
import { getAllProfiles } from '../telescopes.js';
import { isSeestarKind } from '../types/telescopeKind.js';
import { normalizeObjectId } from '../telescopeFiles.js';
import { resolveCanonicalId } from '../catalogAliases.js';
import { focusGuardState } from './focusGuard.js';
import { nativeImagingState, type ImagingPhase } from './native/imagingService.js';
import { readRunningPlan } from './native/planHandoff.js';
import { describeFirmwarePlan, type PlanView } from './native/planView.js';
import { getScopeLink } from './scopeLink.js';
import { getScopeSyncConfig, type ScopeSyncConfig } from './scopeSyncConfig.js';
import { objectIdForTarget, startObjectSync } from './sessionLibrary.js';

export const AUTO_SYNC_INTERVAL_MS = 15_000;
/** The plan is a read from the telescope, so it is looked at no more often than this. */
export const PLAN_READ_EVERY_MS = 60_000;
/** How many busy ticks a completed plan target is retried for before it is left to the scheduled import. */
export const PLAN_TARGET_RETRY_LIMIT = 4;

export interface RunSnapshot { running: boolean; phase: ImagingPhase; target: string | null }

/** `busy`: another import holds the lock. `skipped`: nothing to sync (the target name is not a library object). */
export type SyncOutcome = 'started' | 'busy' | 'skipped';

const objectKey = (name: string): string => resolveCanonicalId(normalizeObjectId(name));

export interface PlanSnapshot { date: string | null; slots: Array<{ key: string; done: boolean }> }

/** One entry per slot of the plan, in order, with whether the telescope has finished it. */
export const snapshotOf = (view: PlanView): PlanSnapshot => ({
  date: view.date,
  slots: view.targets.map(t => ({ key: objectKey(t.name), done: t.status === 'done' })),
});

/**
 * The targets whose slot has become complete since `prev`, one name per object. Slot by slot, so an object that appears twice syncs when each
 * visit completes (the second adds frames), while two visits that complete between the same two reads give one sync. A plan that is not the
 * one `prev` described (first look, another date, a different slot list as after a focus guard resend) is looked at fresh: no names.
 */
export function completedSince(prev: PlanSnapshot | null, view: PlanView): { snapshot: PlanSnapshot; names: string[] } {
  const snapshot = snapshotOf(view);
  const same = prev !== null && prev.date === snapshot.date && prev.slots.length === snapshot.slots.length
    && prev.slots.every((slot, i) => slot.key === snapshot.slots[i].key);
  if (!same || prev === null) return { snapshot, names: [] };
  const names: string[] = [];
  const named = new Set<string>();
  view.targets.forEach((t, i) => {
    if (snapshot.slots[i].done && !prev.slots[i].done && !named.has(snapshot.slots[i].key)) { named.add(snapshot.slots[i].key); names.push(t.name); }
  });
  return { snapshot, names };
}

/** The target to sync when a manual run has just ended, else null. `guardPhase` is the focus guard's. */
export function manualRunEnded(prev: RunSnapshot | null, next: RunSnapshot, guardPhase: string): string | null {
  if (!prev?.running || next.running) return null;
  if (next.phase !== 'stopped' && next.phase !== 'ended') return null;
  if (guardPhase === 'refocusing' || guardPhase === 'waiting') return null;
  return prev.target;
}

export interface AutoSyncDeps {
  scopes: () => Array<{ id: string; host: string }>;
  config: (id: string) => ScopeSyncConfig;
  /** The plan the telescope holds, or null when it has none or cannot be read. */
  plan: (id: string, host: string) => Promise<PlanView | null>;
  run: (id: string) => RunSnapshot;
  guardPhase: (id: string) => string;
  sync: (telescopeId: string, targetName: string, includeSubFrames: boolean) => Promise<SyncOutcome>;
  now: () => number;
}

interface Watched {
  snapshot: PlanSnapshot | null;
  lastPlanRead: number;
  lastRun: RunSnapshot | null;
  /** A stop seen once and waiting to be believed on the next tick. */
  pending: string | null;
  /** Completed plan targets whose sync could not start because another import held the lock. Name -> busy ticks so far. */
  planPending: Map<string, number>;
}

export class ScopeAutoSync {
  private readonly watched = new Map<string, Watched>();
  private ticking = false;

  constructor(private readonly deps: AutoSyncDeps) {}

  private stateOf(id: string): Watched {
    let w = this.watched.get(id);
    if (!w) { w = { snapshot: null, lastPlanRead: -Infinity, lastRun: null, pending: null, planPending: new Map() }; this.watched.set(id, w); }
    return w;
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const scope of this.deps.scopes()) {
        try { await this.watch(scope.id, scope.host); } catch (err) {
          log.warn({ telescopeId: scope.id, err: err instanceof Error ? err.message : err }, '[scope-auto-sync] check failed');
        }
      }
    } finally { this.ticking = false; }
  }

  private async watch(id: string, host: string): Promise<void> {
    const config = this.deps.config(id);
    const w = this.stateOf(id);
    if (config.syncAfterPlanTarget) await this.watchPlan(id, host, w);
    else { w.snapshot = null; w.planPending.clear(); }
    // Completions whose sync could not start last time are retried every tick, not only when the plan is
    // re-read: a busy lock clears on the import's schedule, not the plan's.
    if (config.syncAfterPlanTarget && w.planPending.size > 0) await this.retryPlanTargets(id, w, config);
    if (config.syncAfterManualRun) await this.watchRun(id, w, config);
    else { w.lastRun = null; w.pending = null; }
  }

  private async watchPlan(id: string, host: string, w: Watched): Promise<void> {
    const now = this.deps.now();
    if (now - w.lastPlanRead < PLAN_READ_EVERY_MS) return;
    w.lastPlanRead = now;
    const view = await this.deps.plan(id, host);
    if (!view) return;
    const { snapshot, names } = completedSince(w.snapshot, view);
    w.snapshot = snapshot;
    // Queue, then let retryPlanTargets make the first attempt this same tick, so a busy lock is retried
    // instead of losing the completion (the transition is never seen again).
    for (const name of names) {
      if (!w.planPending.has(name)) w.planPending.set(name, 0);
    }
  }

  /** Try each queued plan target once. `started` and `skipped` settle it; a busy lock keeps it for the next tick. */
  private async retryPlanTargets(id: string, w: Watched, config: ScopeSyncConfig): Promise<void> {
    for (const [name, busyTicks] of [...w.planPending]) {
      if (busyTicks >= PLAN_TARGET_RETRY_LIMIT) {
        w.planPending.delete(name);
        log.warn({ telescopeId: id, target: name, busyTicks }, '[scope-auto-sync] plan target left to the scheduled import: the import lock stayed busy');
        continue;
      }
      const outcome = await this.deps.sync(id, name, config.syncSubFrames);
      log.info({ telescopeId: id, target: name, outcome }, '[scope-auto-sync] plan target finished');
      if (outcome === 'busy') w.planPending.set(name, busyTicks + 1);
      else w.planPending.delete(name);
    }
  }

  private async watchRun(id: string, w: Watched, config: ScopeSyncConfig): Promise<void> {
    const next = this.deps.run(id);
    const guard = this.deps.guardPhase(id);
    if (w.pending !== null) {
      if (next.running) w.pending = null;
      else if (guard !== 'refocusing' && guard !== 'waiting') {
        const outcome = await this.deps.sync(id, w.pending, config.syncSubFrames);
        log.info({ telescopeId: id, target: w.pending, outcome }, '[scope-auto-sync] manual run ended');
        if (outcome !== 'busy') w.pending = null;
      }
    } else {
      w.pending = manualRunEnded(w.lastRun, next, guard);
    }
    w.lastRun = next;
  }
}

function productionDeps(): AutoSyncDeps {
  return {
    scopes: () => getAllProfiles()
      .filter(p => p.archivedAt === null && isSeestarKind(p.kind) && p.hostname.trim() !== '')
      .map(p => ({ id: p.id, host: p.hostname.trim() })),
    config: getScopeSyncConfig,
    plan: async (_id, host) => {
      const held = await readRunningPlan(getScopeLink(host)).catch(() => null);
      return held ? describeFirmwarePlan(held.plan, { latitude: null, longitude: null }) : null;
    },
    run: id => {
      const s = nativeImagingState(id);
      return { running: s.running, phase: s.phase, target: s.target };
    },
    guardPhase: id => focusGuardState(id).phase,
    sync: async (telescopeId, targetName, includeSubFrames) => {
      const objectId = objectIdForTarget(targetName);
      if (!objectId) {
        log.warn({ telescopeId, target: targetName }, '[scope-auto-sync] not a library object, nothing to sync');
        return 'skipped';
      }
      return startObjectSync({ telescopeId, objectId, includeSubFrames }).started ? 'started' : 'busy';
    },
    now: () => Date.now(),
  };
}

let instance: ScopeAutoSync | null = null;
let timer: NodeJS.Timeout | null = null;

/** Starts the loop. Called once at boot, next to the session recorder. */
export function startScopeAutoSync(): void {
  if (timer) return;
  instance ??= new ScopeAutoSync(productionDeps());
  const watcher = instance;
  timer = setInterval(() => void watcher.tick().catch(err => log.warn({ err }, '[scope-auto-sync] tick failed')), AUTO_SYNC_INTERVAL_MS);
  timer.unref();
}

/** For tests. */
export function resetScopeAutoSync(): void {
  if (timer) clearInterval(timer);
  timer = null;
  instance = null;
}
