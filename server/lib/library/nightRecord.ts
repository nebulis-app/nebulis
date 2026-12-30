/**
 * One record per night of an object: how many frames were shot, for how long, and how much of that is in the library.
 * This is meant to be the only place that decides it; a page reads these records and adds them up.
 * tests/backend/nightAgreement.test.ts lists the pages that do not use it yet.
 *
 *   - A frame's exposure comes from its FITS header, else its file name, else the night's sidecar. Otherwise it is
 *     unknown: the frame counts and adds no time. Nothing is assumed.
 *   - Each telescope's night counts the longer of its sub-frames and its own record (sidecar, else stacks). Two
 *     telescopes add up, unless a file of the night names no telescope: then the night is judged as one.
 *   - The JPEG and FITS of a stack are one stack, also when they are filed under two telescopes.
 *   - A file that is in the library and in a linked folder counts once.
 *   - A re-stack saved in the morning belongs to the night before (it is filed there, `stackStartedBeforeRollover`).
 *   - A mosaic's time is also divided by panel (mosaicLayout.ts), by its sub-frames or, when longer, its own record.
 *   - A deleted night is left out, and a processed picture makes no night of its own.
 */
import path from 'path';
import { departedStacks } from './departedStacks.js';
import db from '../db.js';
import { exposureSeconds, isDeviceRestackName, parseFilename } from '../telescopeFiles.js';
import { countedRuns, getCaptureInfoForObject } from './captureInfo.js';
import {
  getFilterAliasMap, isFits, listObjectFiles, normalizeFilterName, NO_FILTER, readSubFrameHeaders, unanimous,
} from './integration.js';
import { nightFilterOverrides } from './nightFilter.js';
import { getLibraryFilesForObject, type LibraryFileRow } from './libraryFiles.js';
import { panelKeysOf, telescopeKinds } from './mosaicLayout.js';
import { isPictureFile, processedNights } from './picturedNights.js';
import { beyondSubFrames, creditStacks, type NightFigure } from './stackCredit.js';
import { objectFingerprint, readStored, store } from './storedTotals.js';

interface Counts {
  /** What was shot, whether or not the frames are here. */
  shotFrames: number;
  shotSec: number;
  /** The sub-frames that are in the library or a linked folder. */
  hereFrames: number;
  hereSec: number;
  /** Of the frames shot, those whose exposure is not known. They add no time. */
  unknownFrames: number;
}

export interface NightPart extends Counts {
  /** Null when a file of the night names no telescope. */
  telescopeId: string | null;
  /** Canonical filter name, or null for none. */
  filter: string | null;
  /** The record the shot figures come from. */
  source: 'subs' | 'sidecar' | 'stacks';
  /** Seconds shot for each mosaic panel, by its key (mosaicLayout.ts). Absent when nothing names one. Time beyond their sum has no known panel. */
  panels?: Record<string, number>;
}

/** The frames of one telescope, filter and exposure, for a page that lists a night by exposure. They add up to the night. */
export interface NightSetting extends Omit<Counts, 'unknownFrames'> {
  telescopeId: string | null;
  filter: string | null;
  /** Seconds per frame, null when not known. */
  exposureSec: number | null;
}

export interface NightRecord extends Counts {
  /** Observing night (YYYY-MM-DD), or 'unknown' for sub-frames with no date. */
  night: string;
  /** `noPicture`: only previews or the device's own record are left. `logged`: entered by hand, with no files. */
  state: 'pictured' | 'noPicture' | 'logged';
  parts: NightPart[];
  settings: NightSetting[];
}

type Figure = NightFigure & { unknown: number };
type ByFilter = Map<string, Figure>;

const sessionDatesStmt = db.prepare<[string], { date: string }>('SELECT date FROM librarySessions WHERE objectId = ? ORDER BY date');
const deletedNightsStmt = db.prepare<[string], { date: string }>('SELECT date FROM libraryDeletedSessions WHERE objectId = ? ORDER BY date');

interface NightFile {
  relPath: string;
  fileName: string;
  role: string | null;
  night: string;
  row: LibraryFileRow | undefined;
  /** An empty FITS file: it is on record for its night and counts for nothing. */
  empty: boolean;
}

/** Every file of the object that counts, one entry for a file that is both in the library and in a linked folder. */
function nightFiles(objectId: string): NightFile[] {
  const rows = new Map(getLibraryFilesForObject(objectId).map(r => [r.relPath, r]));
  // Name, size and time must all agree: names repeat between nights, and FITS frames of one camera are all one size.
  const same = (name: string, r: LibraryFileRow) => JSON.stringify([name, r.bytes, r.captureDate, r.captureTime]);
  const copies = new Set([...rows.values()]
    .filter(r => !r.sourceId && !r.missingSince && r.bytes > 0)
    .flatMap(r => [same(r.fileName, r), same(r.originalName, r)]));

  const out: NightFile[] = [];
  for (const { relPath, fileName, night, role, empty } of listObjectFiles(objectId)) {
    const row = rows.get(relPath);
    if (row?.sourceId && copies.has(same(fileName, row))) continue;
    out.push({ relPath, fileName, role: role(), night: night ?? 'unknown', row, empty });
  }
  return out;
}

const isSub = (f: NightFile): boolean => !f.empty && isFits(f.fileName) && (f.role === 'sub' || parseFilename(f.fileName).type === 'sub');

interface SubFrame { file: NightFile; exposureSec: number | null; rawFilter: string | null }

/** The sub-frames with the exposure each one has, and how many could not be read. */
async function readSubs(objectId: string, files: readonly NightFile[]): Promise<{ subs: SubFrame[]; unreadable: number }> {
  const sidecar = new Map<string, { exposures: (number | null)[]; filters: (string | null)[] }>();
  for (const run of getCaptureInfoForObject(objectId)) {
    if (!run.sessionDate) continue;
    const night = sidecar.get(run.sessionDate) ?? { exposures: [], filters: [] };
    night.exposures.push(run.exposureSec);
    night.filters.push(run.filter);
    sidecar.set(run.sessionDate, night);
  }
  const list = files.filter(isSub);
  const headers = await readSubFrameHeaders(list.map(f => f.relPath));
  const subs: SubFrame[] = [];
  let unreadable = 0;
  for (const file of list) {
    const header = headers.get(file.relPath);
    if (!header) { unreadable++; continue; }
    const night = sidecar.get(file.night);
    subs.push({
      file,
      exposureSec: header.exposureSec ?? exposureSeconds(parseFilename(file.fileName).exposure) ?? unanimous(night?.exposures ?? []),
      rawFilter: header.rawFilter ?? unanimous(night?.filters ?? []),
    });
  }
  return { subs, unreadable };
}

export interface TimedSubFrame {
  captureDate: string | null;
  captureTime: string | null;
  /** The night chosen by hand, if any. */
  nightOverride: string | null;
  exposureSec: number | null;
  /** The night it is filed under, or 'unknown'. */
  night: string;
  telescopeId: string | null;
  /** As the header or the night's sidecar writes it. */
  rawFilter: string | null;
}

/** The object's sub-frames with the time each was taken, for a night that has to be divided. */
export async function subFrameTimes(objectId: string): Promise<TimedSubFrame[]> {
  const { subs } = await readSubs(objectId, nightFiles(objectId));
  return subs.map(({ file, exposureSec, rawFilter }) => {
    const parsed = file.row ? null : parseFilename(file.fileName);
    return {
      captureDate: file.row ? file.row.captureDate : parsed?.date ?? null,
      captureTime: file.row ? file.row.captureTime : parsed?.timestamp?.slice(-6) ?? null,
      nightOverride: file.row?.sessionDateOverride ?? null,
      exposureSec,
      night: file.night,
      telescopeId: file.row?.telescopeId ?? null,
      rawFilter,
    };
  });
}

function addTo(figures: ByFilter, filter: string, frames: number, exposureSec: number | null): void {
  const f = figures.get(filter) ?? { frames: 0, exposureSec: 0, unknown: 0 };
  f.frames += frames;
  if (exposureSec === null) f.unknown += frames; else f.exposureSec += frames * exposureSec;
  figures.set(filter, f);
}

const sum = <T>(items: Iterable<T>, of: (item: T) => number): number => [...items].reduce((n, i) => n + of(i), 0);
/** Whole milliseconds: enough for a planet's exposures, and free of floating-point noise. */
const tidy = (sec: number): number => Math.round(sec * 1000) / 1000;

type Source = NightPart['source'];
interface Entry {
  night: string; telescopeId: string | null; source: Source; filter: string; frames: number; exposureSec: number | null;
  /** The mosaic panels it covers, and each one's weight. Empty when nothing names one. */
  panels: [key: string, weight: number][];
}
const onePanel = (key: string | null): Entry['panels'] => (key === null ? [] : [[key, 1]]);

/**
 * How a part's time divides over mosaic panels. The record that decided the time says so when it names panels (a stack
 * does, and a DWARF's sidecars do); else the sub-frames here do, and time beyond them is taken to be spread the same way.
 */
function panelsOf(recorded: readonly Entry[], subs: readonly Entry[], shotSec: number): Record<string, number> | undefined {
  const from = recorded.some(e => e.panels.length > 0) ? recorded : subs;
  const seconds = (list: readonly Entry[]) => sum(list, e => e.frames * (e.exposureSec ?? 0));
  const total = seconds(from);
  const byPanel = new Map<string, number>();
  for (const e of from) {
    const weights = sum(e.panels, ([, weight]) => weight);
    for (const [key, weight] of e.panels) byPanel.set(key, (byPanel.get(key) ?? 0) + seconds([e]) * weight / weights);
  }
  if (byPanel.size === 0 || total <= 0) return undefined;
  return Object.fromEntries([...byPanel].sort(([a], [b]) => a.localeCompare(b)).map(([key, sec]) => [key, tidy(sec / total * shotSec)]));
}

/** The parts of one telescope's night: its sub-frames, and what its own record holds beyond them. */
function partsOf(telescopeId: string | null, entries: readonly Entry[]): { parts: NightPart[]; settings: NightSetting[] } {
  const by = (source: Source): ByFilter => {
    const out: ByFilter = new Map();
    for (const e of entries) if (e.source === source) addTo(out, e.filter, e.frames, e.exposureSec);
    return out;
  };
  const subs = by('subs');
  const sidecar = by('sidecar');
  const stacks = by('stacks');
  const seconds = (f: ByFilter) => sum(f.values(), x => x.exposureSec);
  const useSidecar = seconds(sidecar) > 0 || stacks.size === 0;
  const recorded = useSidecar ? sidecar : stacks;
  // With no time in either and no sub-frame here, the record still says how many frames there were.
  const extra: ReadonlyMap<string, NightFigure> = subs.size === 0 ? recorded : beyondSubFrames(subs, recorded);

  const parts = [...new Set([...subs.keys(), ...extra.keys()])].sort().map((filter): NightPart => {
    const here = subs.get(filter);
    const more = extra.get(filter);
    const shotSec = tidy((here?.exposureSec ?? 0) + (more?.exposureSec ?? 0));
    const of = (source: Source) => entries.filter(e => e.source === source && e.filter === filter);
    const panels = panelsOf(more ? of(useSidecar ? 'sidecar' : 'stacks') : [], of('subs'), shotSec);
    return {
      telescopeId,
      filter: filter === NO_FILTER ? null : filter,
      source: more ? (useSidecar ? 'sidecar' : 'stacks') : 'subs',
      shotFrames: (here?.frames ?? 0) + (more?.frames ?? 0),
      shotSec,
      hereFrames: here?.frames ?? 0,
      hereSec: tidy(here?.exposureSec ?? 0),
      // A longer record accounts for the frames here too, so their time is known after all.
      unknownFrames: more ? (recorded.get(filter)?.unknown ?? 0) : here?.unknown ?? 0,
      ...(panels ? { panels } : {}),
    };
  });

  const settings = new Map<string, NightSetting>();
  const shotBy: Source = extra.size === 0 ? 'subs' : useSidecar ? 'sidecar' : 'stacks';
  for (const e of entries) {
    if (e.source !== shotBy && e.source !== 'subs') continue;
    const key = `${e.filter}|${e.exposureSec ?? ''}`;
    const filter = e.filter === NO_FILTER ? null : e.filter;
    const s = settings.get(key) ?? { telescopeId, filter, exposureSec: e.exposureSec, shotFrames: 0, shotSec: 0, hereFrames: 0, hereSec: 0 };
    const sec = e.frames * (e.exposureSec ?? 0);
    if (e.source === shotBy) { s.shotFrames += e.frames; s.shotSec = tidy(s.shotSec + sec); }
    if (e.source === 'subs') { s.hereFrames += e.frames; s.hereSec = tidy(s.hereSec + sec); }
    settings.set(key, s);
  }
  return { parts, settings: [...settings.values()] };
}

async function workOut(objectId: string, deleted: ReadonlySet<string>): Promise<{ nights: NightRecord[]; unreadable: number }> {
  const aliases = getFilterAliasMap();
  // The filter a night was shot through, set by hand where the files do not say (nightFilter.ts): it wins over them.
  const overrides = nightFilterOverrides(objectId);
  const filterOf = (night: string, raw: string | null) => normalizeFilterName(overrides.get(night) ?? raw, aliases);
  const files = nightFiles(objectId);
  const panelKey = panelKeysOf(objectId);
  const { subs, unreadable } = await readSubs(objectId, files);
  const entries: Entry[] = subs.map(s => ({
    night: s.file.night, telescopeId: s.file.row?.telescopeId ?? null, source: 'subs',
    filter: filterOf(s.file.night, s.rawFilter), frames: 1, exposureSec: s.exposureSec,
    panels: onePanel(panelKey(s.file.relPath, s.file.fileName)),
  }));

  // One entry per stack, by its path without the extension.
  const owned = new Map<string | null, number>();
  for (const f of files) owned.set(f.row?.telescopeId ?? null, (owned.get(f.row?.telescopeId ?? null) ?? 0) + 1);
  const stacks = new Map<string, NightFile[]>();
  for (const f of files) {
    const parsed = parseFilename(f.fileName);
    if (f.empty || f.night === 'unknown' || parsed.type === 'sub' || parsed.isThumbnail || !parsed.frameCount) continue;
    const key = f.relPath.slice(0, f.relPath.length - path.extname(f.relPath).length);
    stacks.set(key, [...(stacks.get(key) ?? []), f]);
  }
  const stackList = [...stacks.values()].map(copies => {
    const file = copies[0]!;
    const parsed = parseFilename(file.fileName);
    // Copies filed under two telescopes go to the one with more of this object's files.
    const telescopeId = copies.map(c => c.row?.telescopeId ?? null).filter(id => id !== null)
      .sort((a, b) => (owned.get(b) ?? 0) - (owned.get(a) ?? 0) || a.localeCompare(b))[0] ?? null;
    return { relPath: file.relPath, fileName: file.fileName, night: file.night, departed: false, telescopeId, frames: parsed.frameCount ?? 0, exposureSec: exposureSeconds(parsed.exposure), filter: filterOf(file.night, parsed.filter ?? null) };
  });
  // Stacks that moved to another object with their night still cover their frames in a later re-stack here. One pass over
  // the stacks that are here and those that left; only the former add anything.
  const stem = (night: string, name: string) => `${night}/${name.slice(0, name.length - path.extname(name).length)}`;
  const counted = new Set(stackList.map(s => stem(s.night, s.fileName)));
  const gone = departedStacks(objectId).flatMap(d => {
    if (counted.has(stem(d.night, d.fileName))) return [];
    counted.add(stem(d.night, d.fileName));
    const parsed = parseFilename(d.fileName);
    return [{ relPath: d.fileName, fileName: d.fileName, night: d.night, departed: true, telescopeId: d.telescopeId, frames: parsed.frameCount ?? 0,
      exposureSec: exposureSeconds(parsed.exposure), filter: filterOf(d.night, parsed.filter ?? null) }];
  });
  const credit = creditStacks([...stackList, ...gone], s => ({
    fileName: s.fileName, night: s.night, frames: s.frames, exposureSec: s.exposureSec ?? 0, telescopeId: s.telescopeId,
  }));
  for (const [s, frames] of credit) {
    if (s.departed) continue;
    entries.push({
      night: s.night, telescopeId: s.telescopeId, source: 'stacks', filter: s.filter, frames, exposureSec: s.exposureSec,
      panels: onePanel(panelKey(s.relPath, s.fileName)),
    });
  }

  const telescopeOfFile = new Map(getLibraryFilesForObject(objectId).map(r => [r.relPath, r.telescopeId]));
  const runNights = new Map<string, ReturnType<typeof getCaptureInfoForObject>>();
  for (const run of getCaptureInfoForObject(objectId)) {
    if (run.sessionDate && !deleted.has(run.sessionDate)) runNights.set(run.sessionDate, [...(runNights.get(run.sessionDate) ?? []), run]);
  }
  for (const [night, runs] of runNights) {
    for (const run of countedRuns(runs)) {
      if (!run.framesStacked) continue;
      // The panels' own records inside a DWARF mosaic say how its frames divide; they are not counted again.
      const panels = runs.filter(r => r.framesStacked && (r === run || r.sessionFolder.startsWith(`${run.sessionFolder}/`)))
        .flatMap((r): Entry['panels'] => {
          const key = panelKey(`${r.sessionFolder}/`, '');
          return key === null ? [] : [[key, r.framesStacked! * (r.exposureSec ?? run.exposureSec ?? 1)]];
        });
      entries.push({
        night, telescopeId: telescopeOfFile.get(run.sourceRelPath ?? '') ?? null, source: 'sidecar',
        filter: filterOf(night, run.filter), frames: run.framesStacked, exposureSec: run.exposureSec, panels,
      });
    }
  }

  const pictured = new Set(files.filter(f => !f.empty && isPictureFile(f.fileName, f.role)).map(f => f.night));
  const withFiles = new Set([...files.map(f => f.night), ...runNights.keys()]);
  const processed = new Set(processedNights(objectId));
  const sessions = sessionDatesStmt.all(objectId).map(r => r.date).filter(d => d !== 'unknown' && !deleted.has(d));

  const byNight = new Map<string, Entry[]>();
  for (const e of entries) byNight.set(e.night, [...(byNight.get(e.night) ?? []), e]);

  const dates = new Set([...sessions, ...byNight.keys(), ...[...pictured].filter(d => d !== 'unknown')]);
  const nights = [...dates].sort().map((night): NightRecord => {
    const list = byNight.get(night) ?? [];
    const telescopes = new Set(list.map(e => e.telescopeId));
    const each = telescopes.size > 1 && !telescopes.has(null)
      ? [...telescopes].sort().map(id => partsOf(id, list.filter(e => e.telescopeId === id)))
      : [partsOf(telescopes.size === 1 ? list[0]!.telescopeId : null, list)];
    const parts = each.flatMap(e => e.parts);
    const total = (of: (p: NightPart) => number) => tidy(sum(parts, of));
    return {
      night,
      state: pictured.has(night) || processed.has(night) ? 'pictured' : withFiles.has(night) ? 'noPicture' : 'logged',
      shotFrames: total(p => p.shotFrames), shotSec: total(p => p.shotSec),
      hereFrames: total(p => p.hereFrames), hereSec: total(p => p.hereSec),
      unknownFrames: total(p => p.unknownFrames),
      parts,
      settings: each.flatMap(e => e.settings),
    };
  });
  return { nights, unreadable };
}

function isRecordList(value: unknown): value is NightRecord[] {
  return Array.isArray(value) && value.every((n: Partial<NightRecord> | null) => typeof n?.night === 'string' && Array.isArray(n.parts) && Array.isArray(n.settings));
}

/** Every night of one object (not its variants), oldest first. Stored until something it depends on changes. */
export async function objectNights(objectId: string): Promise<NightRecord[]> {
  return (await readObjectNights(objectId)).nights;
}

/** The same, with the number of sub-frames left out because their file could not be read. */
export async function readObjectNights(objectId: string): Promise<{ nights: NightRecord[]; unreadable: number }> {
  const deleted = deletedNightsStmt.all(objectId).map(r => r.date);
  // Taken before the work, so a change made meanwhile leaves a fingerprint the next call does not match.
  const fingerprint = objectFingerprint(objectId, 'record', deleted, getCaptureInfoForObject(objectId), sessionDatesStmt.all(objectId),
    processedNights(objectId), [...getFilterAliasMap()].sort(), telescopeKinds(), departedStacks(objectId),
    [...nightFilterOverrides(objectId)].sort());
  if (fingerprint) {
    const stored = readStored(objectId, 'record', fingerprint);
    if (isRecordList(stored)) return { nights: stored, unreadable: 0 };
  }
  const { nights, unreadable } = await workOut(objectId, new Set(deleted));
  // Not with an unreadable header: the next call tries it again.
  if (fingerprint && unreadable === 0) store(objectId, 'record', fingerprint, nights);
  return { nights, unreadable };
}

/** An object's total: its nights with a picture. A night without one is listed, and counts nothing (owner's rule, 2026-11-26). */
export function countedTotal(nights: readonly NightRecord[]): { nights: number; frames: number; exposureSec: number } {
  const counted = nights.filter(n => n.state === 'pictured');
  // Sub-frames with no date count as time, but nobody knows which night they are.
  return { nights: counted.filter(n => n.night !== 'unknown').length, frames: sum(counted, n => n.shotFrames), exposureSec: tidy(sum(counted, n => n.shotSec)) };
}

/** Time of a night known only from the telescope's own record, beyond the sub-frames that are here. */
export interface RecordedTime {
  night: string;
  telescopeId: string | null;
  filter: string | null;
  seconds: number;
  /** When the night's last stack was saved, on the site's clock; null when only a sidecar is left. */
  savedAt: { date: string; time: string } | null;
}

export async function recordedBeyondSubs(objectId: string): Promise<RecordedTime[]> {
  const nights = (await objectNights(objectId)).filter(n => n.state === 'pictured');
  const saved = nightFiles(objectId)
    .filter(f => !f.empty && f.row?.captureDate && f.row.captureTime && parseFilename(f.fileName).frameCount)
    // An ordinary stack is saved as the imaging ends; a re-stack at any time after it.
    .map(f => ({ night: f.night, telescopeId: f.row!.telescopeId, restack: isDeviceRestackName(f.fileName), date: f.row!.captureDate!, time: f.row!.captureTime! }))
    .sort((a, b) => Number(a.restack) - Number(b.restack) || (b.date + b.time).localeCompare(a.date + a.time));
  return nights.flatMap(({ night, parts }) => parts.flatMap(({ telescopeId, filter, shotSec, hereSec }) => {
    const seconds = shotSec - hereSec;
    if (seconds <= 0) return [];
    const last = saved.find(s => s.night === night && s.telescopeId === telescopeId) ?? saved.find(s => s.night === night);
    return [{ night, telescopeId, filter, seconds, savedAt: last ? { date: last.date, time: last.time } : null }];
  }));
}
