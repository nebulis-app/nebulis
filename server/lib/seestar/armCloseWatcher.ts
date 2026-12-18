/**
 * Switches the dew heater off when the arm closes, however it was closed: from Nebulis, from the Seestar app, or by a plan that parks when
 * it is done. Setup > "Turn dew heater off when the arm closes" (`dewHeaterConfig.offOnArmClose`) used to act only on the Close arm button
 * of the Control page (`closeArmThenHeaterOff`), so a plan's park left the heater running on a folded telescope and drained its battery.
 *
 * It acts on a closing it SEES: the arm reading open on one pass and closed on the next. A telescope that is already folded when the server
 * starts, or when this is switched on, is left alone, and so is a heater someone turns on later by hand. A pass that cannot read the
 * telescope keeps what it knew, so a dropped read is never taken for a closing.
 */
import { log } from '../logger.js';
import { getAllProfiles } from '../telescopes.js';
import { isSeestarKind } from '../types/telescopeKind.js';
import { getDewHeaterConfig } from './dewHeaterConfig.js';
import { setDewHeater } from './scopeControl.js';
import { nativeImagingState } from './native/imagingService.js';
import { getScopeLink } from './scopeLink.js';
import { getTelemetry, heaterOnFromTelemetry } from './telemetry.js';

export const ARM_WATCH_INTERVAL_MS = 10_000;
/** How often a telescope with no reason to watch is looked at: slow enough that a telescope left alone is not kept busy. */
export const ARM_IDLE_INTERVAL_MS = 5 * 60_000;
/** The longest wait between tries while a telescope does not answer. */
export const ARM_BACKOFF_MAX_MS = 5 * 60_000;
/** A run or plan counts as a reason to watch for this long after it ends, as the arm usually closes then. */
export const ARM_AFTER_RUN_MS = 30 * 60_000;

export interface ArmReading { armClosed: boolean | null; heaterOn: boolean | null }

export interface ArmWatchDeps {
  scopes: () => Array<{ id: string; host: string }>;
  enabled: (id: string) => boolean;
  read: (host: string) => Promise<ArmReading>;
  heaterOff: (host: string) => Promise<void>;
  /** Whether there is a reason to read this telescope often: a run or plan going or ended in the last 30 minutes. Default: always. */
  active?: (id: string) => boolean;
  now?: () => number;
}

export class ArmCloseWatcher {
  /** Whether each telescope's arm was closed at the last pass that could read it. */
  private readonly closed = new Map<string, boolean>();
  private ticking = false;
  /** Whether the heater was on at the last reading: a heater left running is itself a reason to keep watching. */
  private readonly heaterOn = new Map<string, boolean>();
  private readonly nextAt = new Map<string, number>();
  private readonly failures = new Map<string, number>();

  constructor(private readonly deps: ArmWatchDeps) {}

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const scope of this.deps.scopes()) {
        try { await this.watch(scope.id, scope.host); } catch (err) {
          log.warn({ telescopeId: scope.id, err: err instanceof Error ? err.message : err }, '[arm-watch] check failed');
        }
      }
    } finally { this.ticking = false; }
  }

  private async watch(id: string, host: string): Promise<void> {
    if (!this.deps.enabled(id)) { this.closed.delete(id); this.heaterOn.delete(id); this.nextAt.delete(id); this.failures.delete(id); return; }
    // Read often only with a reason (a run or plan, or a heater found on); otherwise every few minutes. A telescope that does not answer
    // is tried less and less often, so a telescope that is switched off costs one failed connect now and then, not one every ten seconds.
    const now = (this.deps.now ?? Date.now)();
    if (now < (this.nextAt.get(id) ?? 0)) return;
    let reading: ArmReading;
    try { reading = await this.deps.read(host); } catch {
      const failed = (this.failures.get(id) ?? 0) + 1;
      this.failures.set(id, failed);
      this.nextAt.set(id, now + Math.min(ARM_WATCH_INTERVAL_MS * 2 ** failed, ARM_BACKOFF_MAX_MS));
      return;
    }
    this.failures.delete(id);
    if (reading.heaterOn !== null) this.heaterOn.set(id, reading.heaterOn);
    const reason = (this.deps.active?.(id) ?? true) || this.heaterOn.get(id) === true;
    this.nextAt.set(id, reason ? 0 : now + ARM_IDLE_INTERVAL_MS);
    if (reading.armClosed === null) return;
    const before = this.closed.get(id);
    this.closed.set(id, reading.armClosed);
    if (before !== false || !reading.armClosed || reading.heaterOn !== true) return;
    try {
      await this.deps.heaterOff(host);
      log.info({ telescopeId: id }, '[arm-watch] the arm closed with the dew heater on: heater switched off');
    } catch (err) {
      log.warn({ telescopeId: id, err: err instanceof Error ? err.message : String(err) }, '[arm-watch] the arm closed but the dew heater would not switch off');
    }
  }
}

function productionDeps(): ArmWatchDeps {
  return {
    scopes: () => getAllProfiles()
      .filter(p => p.archivedAt === null && isSeestarKind(p.kind) && p.hostname.trim() !== '')
      .map(p => ({ id: p.id, host: p.hostname.trim() })),
    enabled: id => getDewHeaterConfig(id).offOnArmClose,
    read: async host => {
      const t = await getTelemetry(getScopeLink(host));
      return { armClosed: t.mount.armClosed, heaterOn: heaterOnFromTelemetry(t) };
    },
    heaterOff: host => setDewHeater(getScopeLink(host), false, 100),
    active: id => {
      const run = nativeImagingState(id);
      if (run.running) return true;
      const endedAt = run.endedAt ? Date.parse(run.endedAt) : NaN;
      return Number.isFinite(endedAt) && Date.now() - endedAt < ARM_AFTER_RUN_MS;
    },
  };
}

let instance: ArmCloseWatcher | null = null;
let timer: NodeJS.Timeout | null = null;

/** Starts the loop. Called once at boot, next to the session recorder. */
export function startArmCloseWatcher(): void {
  if (timer) return;
  instance ??= new ArmCloseWatcher(productionDeps());
  const watcher = instance;
  timer = setInterval(() => void watcher.tick().catch(err => log.warn({ err }, '[arm-watch] tick failed')), ARM_WATCH_INTERVAL_MS);
  timer.unref();
}

/** For tests. */
export function resetArmCloseWatcher(): void {
  if (timer) clearInterval(timer);
  timer = null;
  instance = null;
}
