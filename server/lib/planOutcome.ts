/**
 * Plan vs actual: what a planned imaging block actually produced.
 *
 * Planned blocks (plannedSessions) and captured frames (the library) used to
 * live side by side without ever meeting: once a night was over the timeline
 * kept showing the plan with no outcome. This module matches a past block
 * against its object's night in the library and reports
 *
 *   status:      upcoming | in_progress | awaiting_import | done | partial | missed | skipped
 *   achievedSec: how long was shot
 *   frames:      how many frames were shot
 *
 * ── Matching ────────────────────────────────────────────────────────────────
 * A block's object id is a catalog id (what the Planner schedules); the
 * library may hold it under that id, or under a folder id whose `catalogId` is
 * it (mosaics and variants included). What was shot comes from the night
 * record (library/nightRecord.ts), so a night with only its stack or the
 * telescope's own record counts, as it does on the object page.
 *
 *   - The block's observing night is computed in the observer's time zone.
 *   - One block of the object that night gets the whole night. The plan's
 *     question is "did I image it that night", and this survives capture
 *     software writing UTC or local times.
 *   - Several blocks (split sessions) divide the sub-frames by capture time. A
 *     frame goes to the block it was taken in, else the nearest one within
 *     15 min, else to none.
 *   - When that cannot be done, because the night is known from a stack or a
 *     sidecar or a frame has no time, the blocks are judged together: all get
 *     the night's status, and the time is divided by planned length so that
 *     the blocks still add up to the night. `sharedNight` marks them.
 *
 * Nothing here is persisted except the user's own "skipped" mark: outcomes are
 * computed on read, so a late import or a reclassification is reflected the
 * next time the planner loads.
 */
import db from './db.js';
import { OBSERVING_NIGHT_ROLLOVER_HOUR, observingNightDateKey, observingNightGroupingEnabled } from './telescopeFiles.js';
import { addDaysToDateKey, localDateKey, zonedDateTimeToUtc } from './timezone.js';
import { objectNights, subFrameTimes, type NightRecord } from './library/nightRecord.js';
import type { PlannedSession } from './plannedSessions.js';

/** `awaiting_import`: the block has ended but nothing of it is in the library yet, within AWAITING_IMPORT_MS. The
 *  telescope usually syncs hours later, so calling it "missed" straight away would be wrong. */
export type PlanOutcomeStatus = 'upcoming' | 'in_progress' | 'awaiting_import' | 'done' | 'partial' | 'missed' | 'skipped';

export interface PlanOutcome {
  status: PlanOutcomeStatus;
  /** Planned duration of the block, seconds. */
  plannedSec: number;
  /** Seconds shot (0 for upcoming). A frame of unknown exposure adds none. */
  achievedSec: number;
  frames: number;
  /** Set when the night's blocks of this object could not be told apart: status is the whole night's, and time and
   *  frames are this block's share by planned length. */
  sharedNight?: true;
}

/** Achieved / planned at or above this counts as done. Below 1 because a
 *  block's wall-clock time includes downloads, dithering and refocusing. */
export const DONE_RATIO = 0.75;
/** How long after a block ends an empty result is still "awaiting import" rather than "missed". */
export const AWAITING_IMPORT_MS = 24 * 3_600_000;
/** Slack around a block when splitting subs between several blocks. */
export const MATCH_TOLERANCE_MS = 15 * 60_000;

// ─── Library side ────────────────────────────────────────────────────────────

interface SubFrame {
  /** Observing night, YYYY-MM-DD, or null when the sub has no capture date. */
  night: string | null;
  /** Capture instant, or null when the sub has no capture time. */
  at: number | null;
  /** Null when no source gives it. */
  exposureSec: number | null;
}

const objectStmts = {
  byCatalog: db.prepare<[string, string], { objectId: string }>(
    'SELECT objectId FROM libraryObjects WHERE deleted = 0 AND (objectId = ? OR catalogId = ?)',
  ),
};

/** Local capture date + HHMMSS → instant, in the observer's zone. */
function captureInstant(date: string | null, hms: string | null, timeZone: string): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !hms || !/^\d{6}$/.test(hms)) return null;
  const t = zonedDateTimeToUtc(date, {
    hour: Number(hms.slice(0, 2)),
    minute: Number(hms.slice(2, 4)),
    second: Number(hms.slice(4, 6)),
  }, timeZone).getTime();
  return Number.isFinite(t) ? t : null;
}

/** Observing night of a local capture date/time (rolls early-morning back). */
function nightOf(date: string | null, hms: string | null): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (!hms || hms.length < 2) return date;
  const hour = Number(hms.slice(0, 2));
  return Number.isFinite(hour) && hour < OBSERVING_NIGHT_ROLLOVER_HOUR ? addDaysToDateKey(date, -1) : date;
}

/** What the library holds of a catalog id, read at most once per request. */
function libraryOf(catalogId: string, timeZone: string) {
  const ids = objectStmts.byCatalog.all(catalogId, catalogId).map(r => r.objectId);
  let nights: Promise<NightRecord[]> | undefined;
  let subs: Promise<SubFrame[]> | undefined;
  return {
    nights: () => nights ??= Promise.all(ids.map(objectNights)).then(lists => lists.flat()),
    subs: () => subs ??= Promise.all(ids.map(subFrameTimes)).then(lists => lists.flat().map(f => ({
      night: f.nightOverride ?? nightOf(f.captureDate, f.captureTime),
      at: captureInstant(f.captureDate, f.captureTime, timeZone),
      exposureSec: f.exposureSec,
    }))),
  };
}

// ─── Outcomes ────────────────────────────────────────────────────────────────

/** Observing night (YYYY-MM-DD) an instant belongs to, in `timeZone`. */
export function observingNightOfInstant(at: Date, timeZone: string): string {
  return observingNightDateKey(at, timeZone);
}

export interface OutcomeOptions {
  now?: Date;
  /** IANA zone of the observer, for nights and capture times. */
  timeZone: string;
  /** Ids the user marked as skipped. */
  skippedIds?: ReadonlySet<number>;
}

interface Block { id: number; start: number; end: number; plannedSec: number }
interface Got { frames: number; sec: number }

/** The sub-frames of a night, each given to one block at most. */
function splitByTime(blocks: readonly Block[], subs: readonly SubFrame[]): Map<number, Got> {
  const got = new Map(blocks.map(b => [b.id, { frames: 0, sec: 0 }]));
  for (const { at, exposureSec } of subs) {
    if (at === null) continue;
    let nearest: Block | null = null;
    let best = MATCH_TOLERANCE_MS;
    for (const b of blocks) {
      const away = Math.max(b.start - at, at - b.end, 0);
      if (away < best || (away === best && !nearest)) { nearest = b; best = away; }
    }
    if (!nearest) continue;
    const g = got.get(nearest.id)!;
    g.frames++;
    g.sec += exposureSec ?? 0;
  }
  return got;
}

/** A night divided over its blocks by planned length, in whole frames and seconds that add up to the night. */
function shareByLength(blocks: readonly Block[], night: Got): Map<number, Got> {
  const planned = blocks.reduce((n, b) => n + b.plannedSec, 0);
  const got = new Map<number, Got>();
  let before = 0;
  blocks.forEach((b, i) => {
    const after = planned > 0 ? before + b.plannedSec / planned : (i + 1) / blocks.length;
    const part = (total: number) => Math.round(after * total) - Math.round(before * total);
    got.set(b.id, { frames: part(night.frames), sec: part(Math.round(night.sec)) });
    before = after;
  });
  return got;
}

function endedStatus(plannedSec: number, got: Got, endedAgoMs: number): PlanOutcomeStatus {
  if (plannedSec > 0 && Math.round(got.sec) >= plannedSec * DONE_RATIO) return 'done';
  if (got.frames > 0) return 'partial';
  return endedAgoMs < AWAITING_IMPORT_MS ? 'awaiting_import' : 'missed';
}

/**
 * Outcome for each session, keyed by id. Library reads happen once per
 * object, only for blocks that have started.
 */
export async function computePlanOutcomes(sessions: readonly PlannedSession[], opts: OutcomeOptions): Promise<Map<number, PlanOutcome>> {
  const now = (opts.now ?? new Date()).getTime();
  const skipped = (id: number) => opts.skippedIds?.has(id) ?? false;
  const result = new Map<number, PlanOutcome>();
  const grouped = observingNightGroupingEnabled();

  // The blocks of one object in one night, across the sessions given.
  const groups = new Map<string, { objectId: string; night: string; blocks: Block[] }>();
  for (const s of sessions) {
    const start = Date.parse(s.startTime);
    const end = Date.parse(s.endTime);
    const night = observingNightOfInstant(new Date(start), opts.timeZone);
    const key = `${s.objectId}\u0000${night}`;
    const group = groups.get(key) ?? { objectId: s.objectId, night, blocks: [] };
    group.blocks.push({ id: s.id, start, end, plannedSec: Math.max(0, Math.round((end - start) / 1000)) });
    groups.set(key, group);
  }

  const libraries = new Map<string, ReturnType<typeof libraryOf>>();
  for (const { objectId, night, blocks } of groups.values()) {
    for (const b of blocks) {
      if (b.start > now) result.set(b.id, { status: skipped(b.id) ? 'skipped' : 'upcoming', plannedSec: b.plannedSec, achievedSec: 0, frames: 0 });
    }
    const started = blocks.filter(b => b.start <= now);
    if (started.length === 0) continue;

    const library = libraries.get(objectId) ?? libraryOf(objectId, opts.timeZone);
    libraries.set(objectId, library);

    // With "group by observing night" off, the library files a night under its calendar dates.
    const filedUnder = new Set(grouped ? [night] : started.map(b => localDateKey(new Date(b.start), opts.timeZone)));
    const records = (await library.nights()).filter(n => filedUnder.has(n.night));
    const whole: Got = {
      frames: records.reduce((n, r) => n + r.shotFrames, 0),
      sec: records.reduce((n, r) => n + r.shotSec, 0),
    };

    let got = new Map<number, Got>();
    let sharedNight = false;
    if (grouped && blocks.length === 1) {
      got.set(blocks[0]!.id, whole);
    } else {
      const onlySubs = records.every(r => r.parts.every(p => p.source === 'subs'));
      const subs = onlySubs ? (await library.subs()).filter(f => f.night === night) : [];
      if (onlySubs && blocks.length === 1) {
        got.set(blocks[0]!.id, { frames: subs.length, sec: subs.reduce((n, f) => n + (f.exposureSec ?? 0), 0) });
      } else if (onlySubs && subs.every(f => f.at !== null)) {
        got = splitByTime(blocks, subs);
      } else {
        // A skipped block was not shot, unless every one is marked so.
        const kept = started.filter(b => !skipped(b.id));
        got = shareByLength(kept.length > 0 ? kept : started, whole);
        sharedNight = got.size > 1;
      }
    }

    const sharedPlannedSec = started.filter(b => got.has(b.id)).reduce((n, b) => n + b.plannedSec, 0);
    for (const b of started) {
      const mine = got.get(b.id) ?? { frames: 0, sec: 0 };
      let status: PlanOutcomeStatus;
      if (skipped(b.id)) status = 'skipped';
      else if (b.end > now) status = 'in_progress';
      else status = sharedNight ? endedStatus(sharedPlannedSec, whole, now - b.end) : endedStatus(b.plannedSec, mine, now - b.end);
      result.set(b.id, {
        status, plannedSec: b.plannedSec, achievedSec: Math.round(mine.sec), frames: mine.frames,
        ...(sharedNight && got.has(b.id) && { sharedNight: true as const }),
      });
    }
  }
  return result;
}

// ─── Per-night summary (Observations page) ──────────────────────────────────

export interface PlanNightSummary {
  /** Observing night, YYYY-MM-DD, in the observer's zone. */
  night: string;
  /** The catalog id the blocks were planned under. */
  objectId: string;
  objectName: string;
  /** Library object ids holding that catalog id, so a client can match the
   *  summary to its observation cards (which use library ids). */
  libraryObjectIds: string[];
  blocks: number;
  plannedSec: number;
  achievedSec: number;
  frames: number;
  status: PlanOutcomeStatus;
}

function aggregateStatus(statuses: PlanOutcomeStatus[], plannedSec: number, achievedSec: number, frames: number): PlanOutcomeStatus {
  if (statuses.every(s => s === 'skipped')) return 'skipped';
  const live = statuses.filter(s => s !== 'skipped');
  if (live.every(s => s === 'upcoming')) return 'upcoming';
  if (live.some(s => s === 'in_progress' || s === 'upcoming')) return 'in_progress';
  if (frames === 0 && live.some(s => s === 'awaiting_import')) return 'awaiting_import';
  if (plannedSec > 0 && achievedSec >= plannedSec * DONE_RATIO) return 'done';
  return frames > 0 ? 'partial' : 'missed';
}

/**
 * Blocks grouped by (object, observing night), with their outcomes summed —
 * "planned 3 h, got 2 h 40" for an observation, or a missed plan on a night
 * with nothing imaged. Skipped blocks don't count toward planned time unless
 * every block of the group is skipped.
 */
export function summarizePlanByNight(
  sessions: readonly PlannedSession[],
  outcomes: ReadonlyMap<number, PlanOutcome>,
  timeZone: string,
): PlanNightSummary[] {
  const groups = new Map<string, { s: PlannedSession; o: PlanOutcome }[]>();
  for (const s of sessions) {
    const o = outcomes.get(s.id);
    if (!o) continue;
    const key = `${s.objectId}\u0000${observingNightOfInstant(new Date(s.startTime), timeZone)}`;
    const g = groups.get(key);
    if (g) g.push({ s, o });
    else groups.set(key, [{ s, o }]);
  }

  const out: PlanNightSummary[] = [];
  for (const [key, items] of groups) {
    const [objectId, night] = key.split('\u0000');
    const counted = items.every(i => i.o.status === 'skipped') ? items : items.filter(i => i.o.status !== 'skipped');
    const plannedSec = counted.reduce((n, i) => n + i.o.plannedSec, 0);
    const achievedSec = counted.reduce((n, i) => n + i.o.achievedSec, 0);
    const frames = counted.reduce((n, i) => n + i.o.frames, 0);
    out.push({
      night,
      objectId,
      objectName: items[0].s.objectName,
      libraryObjectIds: [...new Set(objectStmts.byCatalog.all(objectId, objectId).map(r => r.objectId))],
      blocks: items.length,
      plannedSec,
      achievedSec,
      frames,
      status: aggregateStatus(items.map(i => i.o.status), plannedSec, achievedSec, frames),
    });
  }
  return out.sort((a, b) => a.night.localeCompare(b.night) || a.objectId.localeCompare(b.objectId));
}
