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
import { getScopeLink } from './scopeLink.js';
import { getTelemetry, heaterOnFromTelemetry } from './telemetry.js';

export const ARM_WATCH_INTERVAL_MS = 10_000;

export interface ArmReading { armClosed: boolean | null; heaterOn: boolean | null }

export interface ArmWatchDeps {
  scopes: () => Array<{ id: string; host: string }>;
  enabled: (id: string) => boolean;
  read: (host: string) => Promise<ArmReading>;
  heaterOff: (host: string) => Promise<void>;
}

export class ArmCloseWatcher {
  /** Whether each telescope's arm was closed at the last pass that could read it. */
  private readonly closed = new Map<string, boolean>();
  private ticking = false;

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
    if (!this.deps.enabled(id)) { this.closed.delete(id); return; }
    let reading: ArmReading;
    try { reading = await this.deps.read(host); } catch { return; }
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
