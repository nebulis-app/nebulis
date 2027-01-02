/** Which logged sessions the control page's History tab and its Operate pointer list. Pure, so it is tested on its own. */
import type { ScopeLogSession, ScopeSessionHealth } from './api/seestarScope';

/**
 * The finished sessions of the night of the last finished session, newest first, whatever object each was. A session counts when it
 * has ended and has a target (a session with no target is left out here (History lists it separately); a telescope plan is split into one session per target). Empty when there is none.
 */
export function nightSessions<T extends Pick<ScopeLogSession, 'night' | 'endedAt' | 'target' | 'startedAt'>>(sessions: T[]): T[] {
  const finished = sessions
    .filter(s => s.endedAt !== null && (s.target?.trim() ?? '') !== '')
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const last = finished[0];
  return last ? finished.filter(s => s.night === last.night) : [];
}

type Listable = Pick<ScopeLogSession, 'night' | 'endedAt' | 'target' | 'startedAt'>;

/** A session counts as imaged when it has ended and has a target. One with no target is listed by History through `isUntargeted`. */
const isListed = (s: Listable): boolean => s.endedAt !== null && (s.target?.trim() ?? '') !== '';

/** The most recent finished session with a target, or null. What Operate points at. */
export function lastFinishedSession<T extends Listable>(sessions: T[]): T | null {
  return sessions.filter(isListed).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null;
}

/**
 * Whether a run that has stopped is still being written to the log, which closes it about a minute later. Until then the newest finished
 * session is the one before it, and calling that the last session would be wrong. A recording switched on by hand can stay open for days
 * and says nothing about the last run.
 */
export function isSavingLastRun(sessions: Array<Pick<ScopeLogSession, 'endedAt' | 'reason'>>): boolean {
  return sessions.some(s => s.endedAt === null && s.reason !== 'manual');
}

/**
 * A finished session with no target: a recording switched on by hand, or a capture or plan that was stopped before it named anything. It is
 * not "what was imaged", so Operate's last-session line ignores it, but History lists it so its readings can still be opened and deleted.
 */
export const isUntargeted = (s: Pick<ScopeLogSession, 'endedAt' | 'target'>): boolean => s.endedAt !== null && (s.target?.trim() ?? '') === '';

/**
 * Every finished session, grouped by observing night: newest night first, newest session first within it (or earliest first with
 * `earliestFirst`, so an evening reads down to the morning). The night is the session's own `night` key (the site's night, not UTC), so
 * a session after midnight stays with the evening it began. Sessions with no target are left out unless `includeRecordings` asks for them.
 */
export function nightGroups<T extends Pick<ScopeLogSession, 'night' | 'endedAt' | 'target' | 'startedAt'>>(
  sessions: T[],
  options: { includeRecordings?: boolean; earliestFirst?: boolean } = {},
): Array<{ night: string; sessions: T[] }> {
  const groups = new Map<string, T[]>();
  const wanted = sessions.filter(s => isListed(s) || (options.includeRecordings === true && isUntargeted(s)));
  for (const session of wanted.sort((a, b) => (options.earliestFirst ? a.startedAt.localeCompare(b.startedAt) : b.startedAt.localeCompare(a.startedAt)))) {
    const list = groups.get(session.night);
    if (list) list.push(session); else groups.set(session.night, [session]);
  }
  return [...groups.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([night, list]) => ({ night, sessions: list }));
}

/**
 * What a night held, for its header: how many different targets, the time on them, the light and frames gathered, and how many sessions ran out of space.
 * Starts that stacked nothing and sessions with no target are not counted. The integration is only given when every counted session knows it: a total
 * of the few that do (a telescope plan reports no stack count) would read as the whole night.
 */
export function nightSummary(sessions: ScopeLogSession[]): {
  targets: number; imagingS: number; integratedS: number | null; framesStacked: number | null; framesDropped: number | null; storageFull: number;
} {
  const counted = sessions.filter(s => (s.target?.trim() ?? '') !== '' && s.framesStacked !== 0);
  const integrations = counted.map(integrationSeconds);
  // Frame counts follow the same rule as integration: a total of the few sessions that report them would read as the whole night. A count
  // that came from the library's files has no "dropped" beside it, so dropped is only given when every session has the telescope's own.
  const framesKnown = counted.length > 0 && counted.every(s => (s.framesStacked ?? s.libraryFrames ?? null) !== null);
  const droppedKnown = counted.length > 0 && counted.every(s => s.framesStacked !== null);
  return {
    targets: new Set(counted.map(objectKey)).size,
    imagingS: counted.reduce((total, s) => total + s.durationS, 0),
    integratedS: integrations.length > 0 && integrations.every(v => v !== null) ? integrations.reduce<number>((total, v) => total + (v ?? 0), 0) : null,
    framesStacked: framesKnown ? counted.reduce((total, s) => total + (s.framesStacked ?? s.libraryFrames ?? 0), 0) : null,
    framesDropped: droppedKnown ? counted.reduce((total, s) => total + (s.framesDropped ?? 0), 0) : null,
    storageFull: counted.filter(ranOutOfSpace).length,
  };
}

/** Under this much free space the telescope stops saving frames. Same line as `NO_SPACE_MB` on the server. */
export const NO_SPACE_MB = 1024;

/** The telescope's storage was full during this session, so it stopped saving frames. */
export const ranOutOfSpace = (session: Pick<ScopeLogSession, 'minFreeMb'>): boolean => session.minFreeMb !== null && session.minFreeMb < NO_SPACE_MB;

/**
 * Seconds of light gathered: frames times exposure. The telescope's own figures where it gave them, else the sub-frames the library holds for
 * the session (`libraryFrames`, `libraryExposureS`). Null when either is unknown.
 */
export function integrationSeconds(session: Pick<ScopeLogSession, 'framesStacked' | 'exposureS'> & { libraryFrames?: number | null; libraryExposureS?: number | null }): number | null {
  const frames = session.framesStacked ?? session.libraryFrames ?? null;
  const exposure = session.exposureS ?? session.libraryExposureS ?? null;
  return frames !== null && exposure !== null ? frames * exposure : null;
}

/** Under this long, slewing and focusing take most of a session, so how much of it was kept says nothing. */
const KEPT_MIN_DURATION_S = 15 * 60;
/** Percent of the imaging time that became kept light. An ordinary night keeps more than half: the rest is reading out, dithering and the odd dropped frame. */
const KEPT_WATCH = 50;
const KEPT_POOR = 25;

export interface SessionVerdict {
  status: ScopeSessionHealth['status'];
  /** What decided it: how the stars looked, how little of the time was kept, or the telescope's storage running out. */
  cause: 'stars' | 'kept' | 'storage';
  /** Percent of the time that became kept light; null when the telescope did not count every part, or the session was short. */
  percent: number | null;
}

/** Only the telescope's own count will do: the library may hold a few of the frames, which is not how few there were. */
function keptPercent(session: ScopeLogSession & { parts?: ScopeLogSession[] }): number | null {
  const parts = session.parts ?? [session];
  if (session.durationS < KEPT_MIN_DURATION_S || parts.some(p => p.framesStacked === null || p.exposureS === null)) return null;
  const light = parts.reduce((total, p) => total + (p.framesStacked ?? 0) * (p.exposureS ?? 0), 0);
  return Math.min(100, Math.round((light / session.durationS) * 100));
}

/** How a finished session went: the worst of its stars, how much of its time was kept, and whether the storage ran out. Null when nothing is known. */
export function sessionVerdict(session: ScopeLogSession & { parts?: ScopeLogSession[] }): SessionVerdict | null {
  const percent = keptPercent(session);
  const rank = { unknown: 0, good: 1, watch: 2, poor: 3 };
  const found: SessionVerdict[] = [];
  if (percent !== null && percent < KEPT_WATCH) found.push({ status: percent < KEPT_POOR ? 'poor' : 'watch', cause: 'kept', percent });
  if (ranOutOfSpace(session)) found.push({ status: 'watch', cause: 'storage', percent });
  if (session.health) found.push({ status: session.health.status, cause: 'stars', percent });
  return found.sort((a, b) => rank[b.status] - rank[a.status])[0] ?? null;
}

/** Sessions of one target this close together are one run: a refocus stops the work and starts it again, and recovery takes up to half an hour. */
export const RUN_GAP_MS = 30 * 60_000;

/** A target's name as the same object however it was typed: "M 81" and "M81" are one. */
const targetKey = (target: string | null): string => (target ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** One panel of a mosaic, whose telescope target is "<mosaic name> r<row>c<column>" as the Mac app writes it. */
export interface MosaicPanel {
  /** The mosaic's own name, without the panel suffix ("M 42"). */
  name: string;
  /** That name as the same object however it was typed, for comparing panels. */
  key: string;
}

/** The mosaic a target names, or null for an ordinary target. */
export function mosaicPanelOf(target: string | null): MosaicPanel | null {
  const match = /^(.+?)\s+r\d+c\d+$/i.exec((target ?? '').trim());
  return match === null ? null : { name: match[1].trim(), key: targetKey(match[1]) };
}

/** What a target counts as in a night's totals: a mosaic's panels are one object, not one each. */

const sum = (values: Array<number | null>): number | null => {
  const known = values.filter((v): v is number => v !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
};
const lowest = (values: Array<number | null>): number | null => {
  const known = values.filter((v): v is number => v !== null);
  return known.length === 0 ? null : Math.min(...known);
};
const highest = (values: Array<number | null>): number | null => {
  const known = values.filter((v): v is number => v !== null);
  return known.length === 0 ? null : Math.max(...known);
};

/** The mosaic a run is, when its parts are that mosaic's panels: its name and how many different panels it took. */
export interface MosaicRun {
  name: string;
  panels: number;
}

/**
 * The object a session is about, however it was named: a plan files "Orion Nebula" and a run started by hand "M42". The server says
 * which library object each is; without that (an older server), the name decides. A mosaic's panel goes by the mosaic's name.
 */
const objectKey = (s: { target: string | null; objectId?: string | null }): string =>
  mosaicPanelOf(s.target)?.key ?? targetKey(s.objectId || s.target);

/** One name for each object in the list: the shortest it was logged under, which is the catalog number where there is one. */
function namesByObject(sessions: ScopeLogSession[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const s of sessions) {
    if (mosaicPanelOf(s.target)) continue;
    const key = objectKey(s);
    const name = (s.target as string).trim();
    const held = names.get(key);
    if (held === undefined || name.length < held.length) names.set(key, name);
  }
  return names;
}

/**
 * One run out of the sessions a refocus split: the same target, the same night, each starting within [RUN_GAP_MS] of the one before
 * ending. A mosaic's panels count as one run too: the Mac sends each panel as "<object> r<row>c<column>", one after another, and a
 * night should read as one mosaic rather than a row per panel. The run carries the light, time and readings of all its parts, the
 * first start and last end, and the newest picture and star health; it takes the id of its newest part, so opening or syncing it
 * works on the latest session. Only finished sessions with a target are in a run. Newest run first. Pure.
 */
export function mergeRuns<T extends ScopeLogSession>(sessions: T[]): Array<T & { parts: T[]; mosaic: MosaicRun | null; label: string | null }> {
  const ordered = sessions.filter(isListed).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const runs: T[][] = [];
  const names = namesByObject(ordered);
  for (const session of ordered) {
    const current = runs[runs.length - 1];
    const previous = current?.[current.length - 1];
    const previousPanel = previous ? mosaicPanelOf(previous.target) : null;
    const panel = mosaicPanelOf(session.target);
    const sameObject = previous !== undefined && (
      targetKey(previous.target) === targetKey(session.target)
      || (previousPanel === null && panel === null && objectKey(previous) === objectKey(session))
      || (previousPanel !== null && panel !== null && previousPanel.key === panel.key)
    );
    const joins = previous !== undefined
      && previous.night === session.night
      && sameObject
      && Date.parse(session.startedAt) - Date.parse(previous.endedAt as string) <= RUN_GAP_MS;
    if (joins) current.push(session); else runs.push([session]);
  }
  return runs.map(parts => {
    const first = parts[0] as T;
    const last = parts[parts.length - 1] as T;
    const newest = <K extends keyof ScopeLogSession>(key: K) => [...parts].reverse().find(p => p[key] != null)?.[key] ?? null;
    const withHealth = [...parts].reverse().find(p => p.health !== null);
    // A run is a mosaic only when every part is a panel of the same mosaic; a refocus split of an ordinary target stays a run of parts.
    const panels = parts.map(p => mosaicPanelOf(p.target));
    const shared = panels[0]?.key ?? null;
    const mosaic: MosaicRun | null = parts.length > 1 && shared !== null && panels.every(p => p?.key === shared)
      // Different panels, not visits: a rotated mosaic goes back to the same panel.
      ? { name: (panels[0] as MosaicPanel).name, panels: new Set(parts.map(p => targetKey(p.target))).size }
      : null;
    return {
      ...last,
      target: mosaic?.name ?? last.target,
      // What the row is called. The target stays as logged: the telescope files its folders under it.
      label: mosaic?.name ?? names.get(objectKey(last)) ?? last.target,
      parts,
      mosaic,
      startedAt: first.startedAt,
      endedAt: last.endedAt,
      samples: parts.reduce((n, p) => n + p.samples, 0),
      durationS: parts.reduce((n, p) => n + p.durationS, 0),
      startBattery: first.startBattery,
      endBattery: last.endBattery,
      minBattery: lowest(parts.map(p => p.minBattery)),
      pluggedIn: parts.every(p => p.pluggedIn),
      maxCpuTempC: highest(parts.map(p => p.maxCpuTempC)),
      minSignalDbm: lowest(parts.map(p => p.minSignalDbm)),
      minFreeMb: lowest(parts.map(p => p.minFreeMb)),
      exposureS: newest('exposureS'),
      framesStacked: sum(parts.map(p => p.framesStacked)),
      framesDropped: sum(parts.map(p => p.framesDropped)),
      libraryFrames: sum(parts.map(p => p.libraryFrames ?? null)),
      libraryExposureS: newest('libraryExposureS'),
      // A run is synced when its last part is: a sync takes the whole object, so it brought the earlier parts too.
      syncedSince: last.syncedSince,
      picture: newest('picture'),
      pictureUrl: newest('pictureUrl'),
      health: withHealth?.health ?? null,
      healthFrames: parts.flatMap(p => p.healthFrames).sort((a, b) => a.at.localeCompare(b.at)),
    } as T & { parts: T[]; mosaic: MosaicRun | null; label: string | null };
  }).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/**
 * Whether the library holds this session's own frames, which is what "Sync again" should mean. A session with a frame count of its own
 * goes by whether files of the object came in since it began (an older server does not say, and only tells whether the library has the object at
 * all), but a telescope plan has no count, so its frames are in the library only when they were found
 * there: another night of the same object being in the library says nothing about this one.
 */
export function hasItsFrames(session: { framesStacked: number | null; libraryFrames?: number | null; inLibrary: boolean; syncedSince?: boolean }): boolean {
  return session.framesStacked !== null ? session.syncedSince ?? session.inLibrary : session.libraryFrames != null;
}

/**
 * Whether a sync started from a session should bring sub-frames too. The profile's own choice, except for a session with no frame count of
 * its own (a telescope plan): its frames and exposure come from the library's sub-frames, so a sync without them would change nothing visible.
 */
export function wantsSubFrames(session: { framesStacked: number | null }, profileSetting: boolean): boolean {
  return profileSetting || session.framesStacked === null;
}
