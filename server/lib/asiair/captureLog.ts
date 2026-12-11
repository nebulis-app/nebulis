/**
 * An ASIAIR night as the ASIAIR itself recorded it: the plan's targets, every autofocus with its curve and temperature,
 * meridian flips, the rotator, guiding run by run with its RMS, and what went wrong.
 *
 * The ASIAIR writes two text logs per plan run into the `log` folder of its storage (see logParse.ts). Each telescope
 * sync copies the new and grown ones to DATA_DIR/asiair-logs/<telescopeId>/, then reads them into asiairEvents and
 * asiairGuideRuns. A file is read whole each time and replaces its own rows, so the log of a night still under way is
 * simply read again on the next sync. The copies stay on disk so a better reader (PARSER_VERSION) can read them again
 * after the ASIAIR has dropped them.
 *
 * The problems (a failed autofocus, a lost guide star, the rotator blocked, centering that failed) also go to the
 * night's logbook as Problem entries, written once: asiairLogbookPosted remembers them, so an entry the user deleted
 * does not come back. The same problem repeated within a few minutes is one entry with a count.
 *
 * Read-only towards the device: listing a folder and reading files over the share Nebulis already syncs from.
 */
import fs from 'fs';
import path from 'path';
import db from '../db.js';
import { ASIAIR_LOG_DIR } from './forget.js';
import { log } from '../logger.js';
import { smbGetFile, smbListDir } from '../smb.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { zonedDateTimeToUtc } from '../timezone.js';
import { createEntry, getEntry, updateEntry } from '../journal.js';
import { resolveImportObjectId } from '../library/importObjectId.js';
import { resolveAsiairRoot } from '../walkers/asiairWalker.js';
import { getAllProfiles, type TelescopeProfile } from '../telescopes.js';
import {
  PROBLEM_TYPES,
  guideStats,
  nightOfLocal,
  parseAutorunLog,
  parseGuideLog,
  sampleFrames,
  type AutorunEvent,
  type AutorunEventType,
} from './logParse.js';

/** Bump when logParse.ts reads more or reads differently: every kept copy is read again on the next sync. */
export const PARSER_VERSION = 2;

const LOG_FILE = /^(Autorun_Log|PHD2_GuideLog)_\d{4}-\d\d-\d\d_\d{6}\.txt$/;
const MAX_LOG_BYTES = 50 * 1024 * 1024;
/** Only trouble this recent is written to the logbook, so a first sync does not fill it with months of old problems. */
const LOGBOOK_DAYS = 7;
/** The same problem again within this long is the same trouble: one logbook entry, counted. */
const GROUP_MS = 20 * 60 * 1000;

interface FileRow { telescopeId: string; name: string; size: number; parserVersion: number; timeZone: string }

const stmts = {
  file: db.prepare<[string, string], FileRow>('SELECT * FROM asiairLogFiles WHERE telescopeId = ? AND name = ?'),
  upsertFile: db.prepare(`INSERT INTO asiairLogFiles (telescopeId, name, size, parserVersion, readAt, timeZone) VALUES (?, ?, ?, ?, ?, ?)
                          ON CONFLICT (telescopeId, name) DO UPDATE SET size = excluded.size, parserVersion = excluded.parserVersion, readAt = excluded.readAt`),
  deleteEvents: db.prepare('DELETE FROM asiairEvents WHERE telescopeId = ? AND file = ?'),
  deleteRuns: db.prepare('DELETE FROM asiairGuideRuns WHERE telescopeId = ? AND file = ?'),
  insertEvent: db.prepare(`INSERT INTO asiairEvents (telescopeId, file, seq, night, at, type, target, objectId, message, dataJson)
                           VALUES (@telescopeId, @file, @seq, @night, @at, @type, @target, @objectId, @message, @dataJson)`),
  insertRun: db.prepare(`INSERT INTO asiairGuideRuns (telescopeId, file, seq, night, startAt, endAt, pixelScale, exposureMs, pierSide,
                           frames, dropped, counted, rmsRa, rmsDec, rmsTotal, peakRa, peakDec, samplesJson)
                         VALUES (@telescopeId, @file, @seq, @night, @startAt, @endAt, @pixelScale, @exposureMs, @pierSide,
                           @frames, @dropped, @counted, @rmsRa, @rmsDec, @rmsTotal, @peakRa, @peakDec, @samplesJson)`),
  posted: db.prepare<[string, string], { entryId: string | null; count: number }>('SELECT entryId, count FROM asiairLogbookPosted WHERE telescopeId = ? AND key = ?'),
  post: db.prepare(`INSERT INTO asiairLogbookPosted (telescopeId, key, entryId, count) VALUES (?, ?, ?, ?)
                    ON CONFLICT (telescopeId, key) DO UPDATE SET count = excluded.count`),
  objectExists: db.prepare<[string], { one: number }>('SELECT 1 AS one FROM libraryObjects WHERE objectId = ? AND deleted = 0'),
};

/** The library object a plan target names, when the library has it. */
function objectIdOf(target: string | null, cache: Map<string, string | null>): string | null {
  if (!target) return null;
  if (!cache.has(target)) {
    let id: string | null = null;
    try {
      const resolved = resolveImportObjectId(target);
      id = stmts.objectExists.get(resolved) ? resolved : null;
    } catch {
      id = null;
    }
    cache.set(target, id);
  }
  return cache.get(target) ?? null;
}

/** A local wall-clock time of the ASIAIR as an instant, read in the observing site's zone. */
export function instantOf(local: string, timeZone: string): string {
  const [h, m, s] = local.slice(11).split(':').map(Number);
  return zonedDateTimeToUtc(local.slice(0, 10), { hour: h, minute: m, second: s }, timeZone).toISOString();
}

/** The zone a file's times are read in: the one it was first read in, else the site's now. */
function zoneOf(telescopeId: string, name: string, siteZone: string): string {
  return stmts.file.get(telescopeId, name)?.timeZone ?? siteZone;
}

/** "Guide star lost" for "[Guide] Guide star lost": the line without the ASIAIR's block tag, and named after what failed
 *  when the line alone does not say ("Plate Solve failed" is a centering that failed). */
export function problemTitle(e: Pick<AutorunEvent, 'type' | 'message'>): string {
  const plain = e.message.replace(/^\[[^\]]+\]\s*/, '');
  return e.type === 'center_failed' ? `Auto-center: ${plain}` : plain;
}

/** Read one log file's text into the tables, replacing what that file gave before. Returns the problems it holds. */
export function ingestLogFile(telescopeId: string, name: string, text: string, siteZone: string, now = new Date()): AutorunEvent[] {
  const timeZone = zoneOf(telescopeId, name, siteZone);
  const objects = new Map<string, string | null>();
  let problems: AutorunEvent[] = [];
  db.transaction(() => {
    stmts.deleteEvents.run(telescopeId, name);
    stmts.deleteRuns.run(telescopeId, name);
    if (name.startsWith('Autorun_Log')) {
      const events = parseAutorunLog(text);
      events.forEach((e, seq) => {
        stmts.insertEvent.run({
          telescopeId, file: name, seq, night: nightOfLocal(e.local), at: instantOf(e.local, timeZone), type: e.type,
          target: e.target, objectId: objectIdOf(e.target, objects), message: e.message, dataJson: JSON.stringify(e.data),
        });
      });
      problems = events.filter(e => PROBLEM_TYPES.has(e.type));
    } else {
      parseGuideLog(text).forEach((run, seq) => {
        const st = guideStats(run);
        stmts.insertRun.run({
          telescopeId, file: name, seq, night: nightOfLocal(run.startLocal),
          startAt: instantOf(run.startLocal, timeZone), endAt: run.endLocal ? instantOf(run.endLocal, timeZone) : null,
          pixelScale: run.pixelScale, exposureMs: run.exposureMs, pierSide: run.pierSide,
          frames: st.frames, dropped: st.dropped, counted: st.counted,
          rmsRa: st.rmsRa, rmsDec: st.rmsDec, rmsTotal: st.rmsTotal, peakRa: st.peakRa, peakDec: st.peakDec,
          samplesJson: JSON.stringify(sampleFrames(run.frames).map(f => [
            Math.round(f.t), f.ra === null ? null : Math.round(f.ra * 100) / 100, f.dec === null ? null : Math.round(f.dec * 100) / 100,
            f.dropped ? 1 : 0, f.settling ? 1 : 0,
          ])),
        });
      });
    }
    stmts.upsertFile.run(telescopeId, name, Buffer.byteLength(text), PARSER_VERSION, now.toISOString(), timeZone);
  })();
  return problems;
}

/** Problems close together, of one kind, under one target: one logbook line each. */
export function groupProblems(problems: AutorunEvent[]): AutorunEvent[][] {
  const groups: AutorunEvent[][] = [];
  const open = new Map<string, AutorunEvent[]>();
  const ms = (local: string) => Date.parse(`${local}Z`);
  for (const e of problems) {
    const key = `${e.type}|${e.target ?? ''}`;
    const g = open.get(key);
    if (g && ms(e.local) - ms(g[g.length - 1].local) <= GROUP_MS) {
      g.push(e);
    } else {
      const fresh = [e];
      groups.push(fresh);
      open.set(key, fresh);
    }
  }
  return groups;
}

/** Write a file's problems to the logbook: a new one as a Problem entry, a known one's count brought up to date. */
export function postProblems(telescopeId: string, file: string, problems: AutorunEvent[], siteZone: string, now = new Date()): number {
  const timeZone = zoneOf(telescopeId, file, siteZone);
  const oldest = now.getTime() - LOGBOOK_DAYS * 86_400_000;
  const objects = new Map<string, string | null>();
  let written = 0;
  for (const group of groupProblems(problems)) {
    const first = group[0];
    const key = `${file}|${first.type}|${first.local}`;
    const title = `${problemTitle(first)}${group.length > 1 ? ` (×${group.length})` : ''}`;
    const clocks = [...new Set(group.map(e => e.local.slice(11, 16)))];
    const body = [`ASIAIR${first.target ? ` · ${first.target}` : ''}`, clocks.join(', ')].join('\n');
    const known = stmts.posted.get(telescopeId, key);
    if (!known) {
      if (Date.parse(instantOf(first.local, timeZone)) < oldest) continue;
      const entry = createEntry({
        night: nightOfLocal(first.local),
        objectId: objectIdOf(first.target, objects),
        kind: 'problem',
        at: instantOf(first.local, timeZone),
        title,
        body,
      }, new Date(), 'asiair');
      stmts.post.run(telescopeId, key, entry.id, group.length);
      written++;
    } else if (known.count < group.length) {
      // The night went on and the same trouble came back: say so on the entry, if the user kept it.
      if (known.entryId && getEntry(known.entryId)) updateEntry(known.entryId, { title, body });
      stmts.post.run(telescopeId, key, known.entryId, group.length);
    }
  }
  return written;
}

/**
 * Copy the ASIAIR's new and grown log files and read them. Called after each sync of an ASIAIR telescope; never throws
 * for a missing `log` folder (an ASIAIR that has not run a plan yet has none).
 */
export async function syncAsiairLogs(profile: TelescopeProfile, opts: { shouldCancel?: () => boolean } = {}): Promise<{ read: number; problems: number }> {
  const root = await resolveAsiairRoot(profile);
  const dir = path.posix.join(root, 'log');
  let entries;
  try {
    entries = await smbListDir(dir, profile);
  } catch {
    return { read: 0, problems: 0 };
  }
  const timeZone = activeSiteTimeZone();
  const keep = path.join(ASIAIR_LOG_DIR, profile.id);
  fs.mkdirSync(keep, { recursive: true });
  let read = 0;
  let problems = 0;
  // Oldest first, so a night's logbook entries are written in the order things happened.
  const files = entries.filter(e => e.type === 'file' && LOG_FILE.test(e.name)).sort((a, b) => a.name.localeCompare(b.name));
  for (const e of files) {
    if (opts.shouldCancel?.()) break;
    if ((e.size ?? 0) > MAX_LOG_BYTES) continue;
    const known = stmts.file.get(profile.id, e.name);
    if (known && known.size === e.size && known.parserVersion === PARSER_VERSION) continue;
    try {
      const buf = await smbGetFile(path.posix.join(dir, e.name), MAX_LOG_BYTES, profile);
      fs.writeFileSync(path.join(keep, e.name), buf);
      const found = ingestLogFile(profile.id, e.name, buf.toString('utf8'), timeZone);
      problems += postProblems(profile.id, e.name, found, timeZone);
      read++;
    } catch (err) {
      log.warn({ file: e.name, err: err instanceof Error ? err.message : String(err) }, '[asiair-log] could not read a log file');
    }
  }
  // Copies the ASIAIR no longer has, read by an older reader: read them again from disk.
  const listed = new Set(files.map(f => f.name));
  for (const name of fs.existsSync(keep) ? fs.readdirSync(keep) : []) {
    if (listed.has(name) || !LOG_FILE.test(name)) continue;
    const known = stmts.file.get(profile.id, name);
    if (known && known.parserVersion === PARSER_VERSION) continue;
    const text = fs.readFileSync(path.join(keep, name), 'utf8');
    problems += postProblems(profile.id, name, ingestLogFile(profile.id, name, text, timeZone), timeZone);
    read++;
  }
  if (read > 0) log.info({ telescope: profile.name, read, problems }, '[asiair-log] logs read');
  return { read, problems };
}

// ─── Reading a night ─────────────────────────────────────────────────────────

export interface CaptureEvent {
  at: string;
  type: AutorunEventType;
  target: string | null;
  objectId: string | null;
  message: string;
  data: Record<string, unknown>;
}

export interface CaptureTarget {
  target: string;
  objectId: string | null;
  firstAt: string;
  lastAt: string;
  lights: number;
  exposureSec: number;
}

export interface CaptureGuideRun {
  startAt: string;
  endAt: string | null;
  pierSide: string | null;
  frames: number;
  dropped: number;
  rmsRa: number | null;
  rmsDec: number | null;
  rmsTotal: number | null;
  peakRa: number | null;
  peakDec: number | null;
  /** [seconds since start, RA″, Dec″, dropped 0/1, settling 0/1], at most 400. */
  samples: [number, number | null, number | null, number, number][];
}

export interface CaptureNight {
  telescopeId: string;
  telescopeName: string | null;
  night: string;
  targets: CaptureTarget[];
  /** Everything but single frames, oldest first. */
  events: CaptureEvent[];
  guideRuns: CaptureGuideRun[];
  summary: {
    lights: number;
    flats: number;
    autofocus: number;
    autofocusFailed: number;
    flips: number;
    problems: number;
    /** Over every run's counted frames, in arc-seconds. */
    rmsRa: number | null;
    rmsDec: number | null;
    rmsTotal: number | null;
    guideFrames: number;
    guideDropped: number;
  };
}

interface EventRow { telescopeId: string; at: string; type: AutorunEventType; target: string | null; objectId: string | null; message: string; dataJson: string }
interface RunRow {
  telescopeId: string; startAt: string; endAt: string | null; pierSide: string | null; frames: number; dropped: number; counted: number
  rmsRa: number | null; rmsDec: number | null; rmsTotal: number | null; peakRa: number | null; peakDec: number | null; samplesJson: string
}

const parse = <T>(json: string, fallback: T): T => {
  try { return JSON.parse(json) as T; } catch { return fallback; }
};

/** Every ASIAIR's record of one night, one per telescope that logged anything that night. */
export function captureNights(night: string): CaptureNight[] {
  const events = db.prepare<[string], EventRow>('SELECT telescopeId, at, type, target, objectId, message, dataJson FROM asiairEvents WHERE night = ? ORDER BY at, file, seq').all(night);
  const runs = db.prepare<[string], RunRow>('SELECT * FROM asiairGuideRuns WHERE night = ? ORDER BY startAt, file, seq').all(night);
  const names = new Map(getAllProfiles().map(p => [p.id, p.name]));
  const ids = [...new Set([...events.map(e => e.telescopeId), ...runs.map(r => r.telescopeId)])];

  return ids.map(telescopeId => {
    const own = events.filter(e => e.telescopeId === telescopeId);
    const ownRuns = runs.filter(r => r.telescopeId === telescopeId);
    const targets = new Map<string, CaptureTarget>();
    let lights = 0;
    let flats = 0;
    for (const e of own) {
      if (e.type === 'flat') flats++;
      if (e.type !== 'light' && e.type !== 'target') continue;
      const name = e.target ?? '';
      if (!name) continue;
      const t = targets.get(name) ?? { target: name, objectId: e.objectId, firstAt: e.at, lastAt: e.at, lights: 0, exposureSec: 0 };
      t.lastAt = e.at;
      if (e.type === 'light') {
        const sec = Number(parse<{ exposureSec?: number }>(e.dataJson, {}).exposureSec) || 0;
        t.lights++;
        t.exposureSec += sec;
        lights++;
      }
      targets.set(name, t);
    }
    const counted = ownRuns.filter(r => r.rmsRa !== null && r.rmsDec !== null && r.counted > 0);
    const n = counted.reduce((s, r) => s + r.counted, 0);
    const pooled = (pick: (r: RunRow) => number) => (n > 0 ? Math.sqrt(counted.reduce((s, r) => s + r.counted * pick(r) ** 2, 0) / n) : null);
    const rmsRa = pooled(r => r.rmsRa as number);
    const rmsDec = pooled(r => r.rmsDec as number);
    const count = (type: AutorunEventType) => own.filter(e => e.type === type).length;
    return {
      telescopeId,
      telescopeName: names.get(telescopeId) ?? null,
      night,
      targets: [...targets.values()],
      events: own.filter(e => e.type !== 'light' && e.type !== 'flat').map(e => ({
        at: e.at, type: e.type, target: e.target, objectId: e.objectId, message: e.message, data: parse(e.dataJson, {}),
      })),
      guideRuns: ownRuns.map(r => ({
        startAt: r.startAt, endAt: r.endAt, pierSide: r.pierSide, frames: r.frames, dropped: r.dropped,
        rmsRa: r.rmsRa, rmsDec: r.rmsDec, rmsTotal: r.rmsTotal, peakRa: r.peakRa, peakDec: r.peakDec,
        samples: parse(r.samplesJson, []),
      })),
      summary: {
        lights,
        flats,
        autofocus: count('autofocus'),
        autofocusFailed: count('autofocus_failed'),
        flips: count('flip'),
        problems: own.filter(e => PROBLEM_TYPES.has(e.type)).length,
        rmsRa,
        rmsDec,
        rmsTotal: rmsRa !== null && rmsDec !== null ? Math.hypot(rmsRa, rmsDec) : null,
        guideFrames: ownRuns.reduce((s, r) => s + r.frames, 0),
        guideDropped: ownRuns.reduce((s, r) => s + r.dropped, 0),
      },
    };
  });
}
