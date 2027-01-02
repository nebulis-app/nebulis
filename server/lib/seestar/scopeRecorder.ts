/**
 * Logs the telescope's readings while it images, on the server, so a night is kept even when no page is open.
 *
 * A telescope is logged while the telescope's own imaging or a plan run is using it, or while someone has switched recording on by hand
 * (for a night imaged from the Seestar's own app). It reads the same cached telemetry snapshot the control page does, so logging adds at
 * most one read per interval. It keeps going for a minute after the job ends, which catches the park and the cool-down, and it ends
 * the session if the telescope stops answering for several minutes.
 */
import { log } from '../logger.js';
import { getAllProfiles, getProfileById } from '../telescopes.js';
import { isSeestarKind } from '../types/telescopeKind.js';
import { observingNightDateKey } from '../telescopeFiles.js';
import { getActiveSite } from '../observingSites.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { nativeImagingState, nativeRunNumber } from './native/imagingService.js';
import { getScopeLink } from './scopeLink.js';
import { activeSiteWeather } from './scopeLogWeather.js';
import { getTelemetry, type ScopeTelemetry } from './telemetry.js';
import { NO_SPACE_MB, savingVolumeFreeMb } from './planRunPreflight.js';
import { readRunningPlan } from './native/planHandoff.js';
import { describeFirmwarePlan } from './native/planView.js';
import type { SessionHealth } from './sessionHealth.js';
import { addEvents, addSample, closeOpenSessions, endSession, pruneExpired, resumableSessions, sampleFrom, setSessionFilter, setSessionHealth, setSessionLocation, setSessionPicture, setSessionPolar, setSessionRun, setSessionTarget, startSession, type LogReason, type ResumableSession, type SampleWeather, type SessionHealthPoint, type SessionHealthSummary } from './scopeLogStore.js';
import { savePicture } from './scopeSessionPictures.js';
import { getHealthTracker, peekHealthTracker } from './sessionHealth.js';
import { getLiveStack, peekLiveStack } from '../liveStack/session.js';
import { normalizeObjectId } from '../telescopeFiles.js';
import { resolveCanonicalId } from '../catalogAliases.js';

export const SAMPLE_INTERVAL_MS = 15_000;
/** Ticks to keep logging after the job ends: a minute at the default interval. */
const GRACE_TICKS = 4;
/** Consecutive failed reads before the session is closed: about five minutes. */
const MAX_FAILURES = 20;
/** How often finished sessions older than the keep setting are dropped, besides at start-up. */
const PRUNE_EVERY_MS = 6 * 3_600_000;
/** A restart shorter than this carries on with the session it interrupted instead of starting another. */
export const RESUME_WITHIN_MS = 10 * 60_000;
/** Ticks between saving the session's stack picture: a minute at the default interval. */
const PICTURE_EVERY_TICKS = 4;

export interface Imaging {
  reason: Exclude<LogReason, 'manual'>;
  target: string | null;
  framesTaken: number | null;
  framesStacked: number | null;
}

export interface RecorderDeps {
  now: () => Date;
  scopes: () => Array<{ id: string; host: string }>;
  /** What Nebulis is doing with the telescope, or null when nothing. */
  imaging: (id: string) => Imaging | null;
  /**
   * Whether the telescope's own plan is working. It may say which target the plan is on and how many frames it has stacked, which names
   * and splits the session like a capture would; a plain true only logs the night. Optional so a test can leave it out.
   */
  plan?: (id: string, host: string) => Promise<boolean | Imaging>;
  /**
   * Called every reading while Nebulis has a capture or a plan going, so what a page would keep alive (the star measurements and the
   * stack picture, which stop by themselves a minute and a half after the last page asks) carries on with no page open. Optional so a
   * test can leave it out.
   */
  keepWatching?: (id: string) => void;
  read: (host: string) => Promise<ScopeTelemetry>;
  /** The observing site Nebulis is using, to say where a session took place. Optional so a test can leave it out. */
  site?: () => { name: string | null; latitude: number | null; longitude: number | null } | null;
  /** The forecast for the site in the hour of a reading, or null when none is cached. Optional so a test can leave it out. */
  weather?: (at: Date) => SampleWeather | null;
  night: (now: Date) => string;
  /** Called once a session has been closed, so the library's figures for it can be saved. Optional so a test can leave it out. */
  ended?: (sessionId: string) => void;
  /** The telescope's own run figures while it images. Optional so a test can leave it out. */
  run?: (id: string) => { exposureS: number | null; stacked: number | null; dropped: number | null; runNumber?: number } | null;
  /** Star health for `target`, only when a page has it being measured for that target. Never starts measuring. Optional. */
  health?: (id: string, target: string) => { summary: SessionHealthSummary; frames: SessionHealthPoint[] } | null;
  /** The stack picture as a JPEG, only when a page is showing the stack. Never starts fetching it. Optional. */
  picture?: (id: string) => Promise<Buffer | null>;
}

/** Whether two target names are the same object, by the importer's own naming ("M 81" and "M81", "Lunar" and "Moon"). */
export function sameTarget(a: string, b: string): boolean {
  return resolveCanonicalId(normalizeObjectId(a)) === resolveCanonicalId(normalizeObjectId(b));
}

export interface RecordingState {
  recording: boolean;
  /** Recording was switched on by hand, so it continues until switched off. */
  manual: boolean;
  sessionId: string | null;
  reason: LogReason | null;
}

interface Active {
  sessionId: string;
  reason: LogReason;
  /** Which of Nebulis's runs this session is logging (see `nativeRunNumber`). */
  runNumber?: number;
  quietTicks: number;
  failures: number;
  /** The session's location has been written (or there was none to write). */
  placed?: boolean;
  /** The filter has been read with frames stacking. It cannot change while the scope images, so it is not asked again. */
  filterRecorded?: boolean;
  /** The object the session is about. Unknown for a session picked up after a restart until the next reading names it. */
  target?: string | null;
  /** The out-of-space event has been written for this session. */
  storageFlagged?: boolean;
  /** Readings since the picture was last saved. */
  sincePicture?: number;
}

export class ScopeRecorder {
  private readonly manual = new Set<string>();
  /** Telescopes Nebulis has disconnected from: no reading until Connect, even if a job on the telescope continues. */
  private readonly paused = new Set<string>();
  private readonly active = new Map<string, Active>();
  private ticking = false;

  constructor(private readonly deps: RecorderDeps) {}

  state(id: string): RecordingState {
    const a = this.active.get(id);
    return { recording: a !== undefined, manual: this.manual.has(id), sessionId: a?.sessionId ?? null, reason: a?.reason ?? null };
  }

  /** Switch hand recording on or off. Off still lets a running capture or plan keep the session going. */
  setManual(id: string, on: boolean): void {
    if (on) this.manual.add(id);
    else this.manual.delete(id);
  }

  /** Disconnect stops the readings; Connect lets them start again. Called by the control page. */
  setPaused(id: string, paused: boolean): void {
    if (paused) {
      this.paused.add(id);
      this.finish(id);
      return;
    }
    this.paused.delete(id);
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const scopes = this.deps.scopes();
      const known = new Set(scopes.map(s => s.id));
      for (const id of [...this.active.keys()]) if (!known.has(id)) this.finish(id);
      await Promise.all(scopes.map(s => this.tickScope(s.id, s.host)));
    } finally {
      this.ticking = false;
    }
  }

  /**
   * Picks up sessions a restart interrupted. The next tick carries on adding readings to them; if the job has finished meanwhile, the
   * usual grace period ends them. Telescopes that already have a session are left as they are.
   */
  resume(sessions: ResumableSession[]): void {
    for (const s of sessions) {
      if (this.active.has(s.telescopeId)) continue;
      this.active.set(s.telescopeId, { sessionId: s.id, reason: s.reason, quietTicks: 0, failures: 0 });
    }
  }

  /** Ends every session, for shutdown. */
  stop(): void {
    for (const id of [...this.active.keys()]) this.finish(id);
  }

  private finish(id: string): void {
    const a = this.active.get(id);
    if (!a) return;
    this.active.delete(id);
    endSession(a.sessionId, this.deps.now());
    try { this.deps.ended?.(a.sessionId); } catch (err) { log.warn({ id: a.sessionId, err: err instanceof Error ? err.message : err }, '[scope-log] library figures failed'); }
  }

  /**
   * What a finished session leaves behind, saved while the run is still going so nothing depends on catching its last moment: the run's
   * figures every reading, the star health when a page has it measured for this target, and the stack picture about once a minute when
   * a page is showing it. Nothing here starts a measurement or a fetch.
   */
  private async keepRun(id: string, a: Active, imaging: Imaging): Promise<void> {
    // A plan has no Nebulis run to read: its stacked count comes from the telescope's own copy of the plan.
    const run = this.deps.run?.(id) ?? (imaging.reason === 'plan' && imaging.framesStacked !== null ? { exposureS: null, stacked: imaging.framesStacked, dropped: null } : null);
    if (run) setSessionRun(a.sessionId, run);
    if (a.target) {
      const health = this.deps.health?.(id, a.target) ?? null;
      if (health) setSessionHealth(a.sessionId, health.summary, health.frames);
    }
    a.sincePicture = (a.sincePicture ?? PICTURE_EVERY_TICKS) + 1;
    if (this.deps.picture && a.sincePicture >= PICTURE_EVERY_TICKS) {
      a.sincePicture = 0;
      try {
        const jpeg = await this.deps.picture(id);
        const name = jpeg ? savePicture(a.sessionId, jpeg) : null;
        if (name) setSessionPicture(a.sessionId, name);
      } catch (err) {
        log.warn({ telescopeId: id, err: err instanceof Error ? err.message : err }, '[scope-log] could not save the stack picture');
      }
    }
  }

  private async tickScope(id: string, host: string): Promise<void> {
    if (this.paused.has(id)) {
      this.finish(id);
      return;
    }
    let imaging = this.deps.imaging(id);
    let reason: LogReason | null = imaging?.reason ?? (this.manual.has(id) ? 'manual' : null);
    // A plan the telescope runs by itself is a night worth logging too. The production probe is throttled to once a minute. When it
    // names the target the plan is on, each target is its own session, like a capture, and so shows in History.
    if (reason === null && this.deps.plan) {
      const plan = await this.deps.plan(id, host);
      if (plan) {
        reason = 'plan';
        if (typeof plan === 'object') imaging = plan;
      }
    }
    let a = this.active.get(id);
    // A session is one object: when the telescope's own imaging moves to another target, the open session ends here and a new one
    // starts below, so a night of three objects is three sessions.
    if (a && imaging?.target && a.target && !sameTarget(a.target, imaging.target)) {
      this.finish(id);
      a = undefined;
    }
    // A session that began before its target was known (a restart, or a plan still slewing to its first object) takes the name now.
    if (a && !a.target && imaging?.target) {
      a.target = imaging.target;
      setSessionTarget(a.sessionId, imaging.target);
    }
    // Stopped and started again before the session closed: the new run counts its frames from zero, so it gets a session of its own.
    // History shows the two as parts of one row.
    const runNumber = this.deps.run?.(id)?.runNumber;
    if (a && imaging?.reason === 'capture' && a.runNumber !== undefined && runNumber !== undefined && runNumber !== a.runNumber) {
      this.finish(id);
      a = undefined;
    }
    if (!a) {
      if (!reason) return;
      const now = this.deps.now();
      a = { sessionId: startSession({ telescopeId: id, night: this.deps.night(now), reason, target: imaging?.target ?? null, at: now }), reason, quietTicks: 0, failures: 0, target: imaging?.target ?? null, sincePicture: PICTURE_EVERY_TICKS };
      this.active.set(id, a);
      log.info({ telescopeId: id, reason }, '[scope-log] session started');
    }

    if (imaging?.reason === 'capture') a.runNumber ??= runNumber;
    if (reason) a.quietTicks = 0;
    else if (++a.quietTicks > GRACE_TICKS) {
      this.finish(id);
      return;
    }

    // The job is over but the session is still open: take the totals it ended on, which a short run has no other way to get.
    if (!imaging && a.reason === 'capture') {
      const ended = this.deps.run?.(id);
      // A run that started and ended between two readings is not this session's.
      if (ended && (a.runNumber === undefined || ended.runNumber === a.runNumber)) setSessionRun(a.sessionId, ended);
    }

    try {
      const t = await this.deps.read(host);
      const at = this.deps.now();
      addSample(a.sessionId, sampleFrom(t, at, imaging ? { taken: imaging.framesTaken, stacked: imaging.framesStacked } : null, this.deps.weather?.(at) ?? null));
      addEvents(a.sessionId, t.events);
      // What the wheel was on for this object: the "LP" or "IRCUT" the telescope reports, so History can say what the light came through.
      if (!a.filterRecorded) {
        const position = t.filterWheel.position;
        const name = position === null ? null : t.filterWheel.names[position] ?? null;
        if (name) {
          // The wheel can still be turning when a run starts: only a reading with frames stacked settles it.
          const stacking = (imaging?.framesStacked ?? 0) > 0;
          setSessionFilter(a.sessionId, name, stacking);
          a.filterRecorded = stacking;
        }
      }
      // The scope sends no event when its storage fills, so the log says it: once, at the first reading under the line.
      const free = savingVolumeFreeMb(t);
      if (!a.storageFlagged && free !== null && free < NO_SPACE_MB) {
        a.storageFlagged = true;
        addEvents(a.sessionId, [{ at: at.toISOString(), event: 'Storage', state: 'full', detail: `${Math.round(free)} MB free` }]);
      }
      if (imaging) {
        // Before keepRun, so the measurement it reads is one that is being made.
        this.deps.keepWatching?.(id);
        await this.keepRun(id, a, imaging);
      }
      if (!a.placed) {
        // Where the session is, once, from its first reading: the site Nebulis plans for, else where the telescope says it is.
        const site = this.deps.site?.() ?? null;
        const place = site?.latitude != null && site.longitude != null
          ? { latitude: site.latitude, longitude: site.longitude, siteName: site.name?.trim() || null }
          : t.location.latitude !== null && t.location.longitude !== null
            ? { latitude: t.location.latitude, longitude: t.location.longitude, siteName: null }
            : null;
        if (place) setSessionLocation(a.sessionId, place);
        // The polar alignment the scope held when the night began, so a poor one can be named when the stars trail.
        if (t.polar && t.polar.totalDeg !== null) {
          setSessionPolar(a.sessionId, { totalDeg: t.polar.totalDeg, azimuthDeg: t.polar.azimuthDeg, altitudeDeg: t.polar.altitudeDeg, at: t.polar.at });
        }
        a.placed = true;
      }
      a.failures = 0;
    } catch (err) {
      a.failures++;
      if (a.failures === 1) log.warn({ telescopeId: id, err: err instanceof Error ? err.message : err }, '[scope-log] could not read the telescope');
      if (a.failures >= MAX_FAILURES) this.finish(id);
    }
  }
}

function productionDeps(): RecorderDeps {
  return {
    now: () => new Date(),
    // Loaded here, not at the top, so the library lookups do not load with the recorder.
    ended: sessionId => {
      void import('./sessionFigures.js')
        .then(m => m.refreshSessionLibraryFigures({ sessionId }))
        .catch(err => log.warn(`[scopeRecorder] Could not refresh library figures for session ${sessionId}: ${err instanceof Error ? err.message : String(err)}`));
    },
    scopes: () => getAllProfiles()
      .filter(p => p.archivedAt === null && isSeestarKind(p.kind) && p.hostname.trim() !== '')
      .map(p => ({ id: p.id, host: p.hostname.trim() })),
    imaging: id => {
      // The telescope's own imaging is logged like any capture; the frame counts come from the telescope's reports.
      const native = nativeImagingState(id);
      if (native.running) return { reason: 'capture', target: native.target, framesTaken: null, framesStacked: native.stack?.stacked ?? null };
      return null;
    },
    run: id => {
      const native = nativeImagingState(id);
      // A finished run keeps its counts until the next one starts.
      return native.running || native.stack ? { exposureS: native.exposureS, stacked: native.stack?.stacked ?? null, dropped: native.stack?.dropped ?? null, runNumber: nativeRunNumber(id) } : null;
    },
    health: (id, target) => {
      const snapshot = peekHealthTracker(id)?.snapshot();
      if (!snapshot || !snapshot.target || snapshot.frames.length === 0 || !sameTarget(snapshot.target, target)) return null;
      return healthOf(snapshot);
    },
    picture: async id => {
      // Only while the scope is really stacking: once it stops, the live session shows one dark frame, which must not replace the stack picture.
      const live = peekLiveStack(id);
      return live?.showsStack() ? (await live.preview(undefined, 720)) ?? null : null;
    },
    plan: async (id, host) => {
      const hit = planProbe.get(id);
      if (hit && Date.now() - hit.at < 60_000) return hit.working;
      const held = await readRunningPlan(getScopeLink(host)).catch(() => null);
      const working: boolean | Imaging = held?.state === 'working' ? planNow(held.plan) : false;
      planProbe.set(id, { at: Date.now(), working });
      return working;
    },
    keepWatching: id => {
      const profile = getProfileById(id);
      if (!profile) return;
      // The same two a Control page starts when it opens. A stack paused on purpose stays paused: `watch` does not restart it.
      getHealthTracker(profile).watch();
      getLiveStack(profile).watch();
    },
    read: host => getTelemetry(getScopeLink(host)),
    weather: at => activeSiteWeather(at),
    site: () => { const s = getActiveSite(); return { name: s.name, latitude: s.latitude, longitude: s.longitude }; },
    night: now => observingNightDateKey(now, activeSiteTimeZone()),
  };
}

let instance: ScopeRecorder | null = null;
let timer: NodeJS.Timeout | null = null;
let pruneTimer: NodeJS.Timeout | null = null;
/** Last answer of the once-a-minute plan probe, per telescope. */
const planProbe = new Map<string, { at: number; working: boolean | Imaging }>();

/** The target a working plan is on, and the frames it has stacked, read from the telescope's own copy of the plan. */
function planNow(plan: unknown): Imaging {
  const view = describeFirmwarePlan(plan, { latitude: null, longitude: null });
  const current = view.currentIndex === null ? null : view.targets[view.currentIndex] ?? null;
  return { reason: 'plan', target: current?.name ?? null, framesTaken: null, framesStacked: current?.stackedFrames ?? null };
}

export function scopeRecorder(): ScopeRecorder {
  instance ??= new ScopeRecorder(productionDeps());
  return instance;
}

/** Starts the logging loop. Called once at boot. */
export function startScopeRecorder(): void {
  if (timer) return;
  const recorder = scopeRecorder();
  const now = new Date();
  const resumed = resumableSessions(now, RESUME_WITHIN_MS);
  recorder.resume(resumed);
  const closed = closeOpenSessions(now, new Set(resumed.map(s => s.id)));
  if (closed > 0) log.info({ closed }, '[scope-log] closed sessions left open by a restart');
  if (resumed.length > 0) log.info({ resumed: resumed.length }, '[scope-log] carrying on with sessions a restart interrupted');
  pruneExpired(new Date());
  pruneTimer = setInterval(() => { try { pruneExpired(new Date()); } catch (err) { log.warn({ err }, '[scope-log] prune failed'); } }, PRUNE_EVERY_MS);
  pruneTimer.unref();
  timer = setInterval(() => void recorder.tick().catch(err => log.warn({ err }, '[scope-log] tick failed')), SAMPLE_INTERVAL_MS);
  timer.unref();
}

/** For tests. */
export function resetScopeRecorder(): void {
  if (timer) clearInterval(timer);
  timer = null;
  if (pruneTimer) clearInterval(pruneTimer);
  pruneTimer = null;
  instance?.stop();
  instance = null;
}

const middle = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
};

/** The parts of a health snapshot a session keeps: the verdict on the whole run (not on how its last frames looked), the medians and the per-frame series. Pure. */
export function healthOf(snapshot: SessionHealth): { summary: SessionHealthSummary; frames: SessionHealthPoint[] } {
  const finite = (v: number | null): v is number => v !== null && Number.isFinite(v);
  const frames = snapshot.frames.map(f => ({ at: f.at, fwhm: f.fwhm, starCount: f.starCount, elongation: f.elongation }));
  return {
    summary: {
      status: snapshot.run.status,
      reasons: snapshot.run.reasons.map(r => ({ ...r })),
      frameCount: frames.length,
      medianFwhm: middle(frames.map(f => f.fwhm).filter(finite)),
      medianStars: middle(frames.map(f => f.starCount)),
      medianElongation: middle(frames.map(f => f.elongation).filter(finite)),
    },
    frames,
  };
}
