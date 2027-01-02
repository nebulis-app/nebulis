/**
 * The measured sub-frames shot at one observing site, for the cards that say something about the site itself: the sky
 * over the nights (`skyTrend.ts`) and how reliable the forecast is there (`../forecastVerification.ts`).
 *
 * A frame carries no site, so its night decides, in the order of `sessionLocation`: the site picked for the night, then
 * the position its files recorded, then the default site. Every frame of the library has to be looked at, so they are
 * read in pages with a pause between, and what is worked out from them is kept until something it depends on changes.
 */
import db from '../db.js';
import { observingNightGroupingEnabled, parseFilename } from '../telescopeFiles.js';
import { getDefaultSite, listSites, type ObservingSite } from '../observingSites.js';
import { siteTimeZone } from '../siteTimeZone.js';
import { zonedDateTimeToUtc } from '../timezone.js';
import { isUngradedObject } from '../ungradedObjects.js';
import { distanceMeters } from '../library/sessionLocation.js';
import { sessionDateForRow } from '../library/libraryFiles.js';
import { getFilterAliases } from '../library/integration.js';
import { libraryChangeNumber } from '../library/storedTotals.js';
import { FRAME_METRICS_VERSION, type FrameMetrics } from './measure.js';
import { coerceMetrics } from './metricsRecord.js';
import { frameAnalysisGeneration } from './cache.js';

interface FrameRow {
  relPath: string; metricsJson: string; version: number; objectId: string | null; telescopeId: string | null; fileName: string | null;
  captureDate: string | null; captureTime: string | null; sessionDateOverride: string | null;
}
interface NightRow { objectId: string; date: string; siteId: string | null; lat: number | null; lon: number | null }

const stmts = {
  /** One page of measured frames by key. The ones that do not count are skipped in code, so a page is never a long search. */
  frames: db.prepare<[string, number], FrameRow>(
    `SELECT fm.relPath, fm.metricsJson, fm.version, lf.objectId, lf.telescopeId, lf.fileName, lf.captureDate, lf.captureTime, lf.sessionDateOverride
       FROM frameMetrics fm LEFT JOIN libraryFiles lf ON lf.relPath = fm.relPath
      WHERE fm.relPath > ? ORDER BY fm.relPath LIMIT ?`,
  ),
  /** The place kept for each night. Read as it is: opening files to look for one is for the import and the night's page. */
  nights: db.prepare<[], NightRow>('SELECT objectId, date, siteId, lat, lon FROM librarySessions'),
};

/** Frames read and judged between two turns of the event loop. */
const FRAMES_PER_TURN = 250;
export const yieldTurn = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

/** Nights this close to the site share its sky and its weather. Wider than the match that names a night's site, because a
 *  telescope often records its position rounded to a kilometer or so. */
export const SAME_SKY_M = 5_000;

/** A site that has a position. */
export type LocatedSite = ObservingSite & { latitude: number; longitude: number };

export interface SiteFrame {
  relPath: string;
  objectId: string;
  telescopeId: string | null;
  fileName: string;
  night: string;
  /** When it was taken, ms since 1970 (UTC), or null when the library has no capture time. */
  at: number | null;
  parsed: ReturnType<typeof parseFilename>;
  metrics: FrameMetrics;
}

/** Says of a night whether it was shot at the site. */
function nightsAtSite(site: LocatedSite, nights: NightRow[]): (objectId: string, night: string) => boolean {
  const near = (lat: number, lon: number) => distanceMeters({ lat: site.latitude, lon: site.longitude }, { lat, lon }) <= SAME_SKY_M;
  const sites = new Map(listSites().map(s => [s.id, s]));
  const nearSite = (s: ObservingSite) => s.id === site.id || (s.latitude !== null && s.longitude !== null && near(s.latitude, s.longitude));
  const byDefault = nearSite(getDefaultSite());
  const here = new Map(nights.map(n => {
    const tagged = n.siteId !== null ? sites.get(n.siteId) : undefined;
    // (0, 0) is what older versions stored for "no position".
    const recorded = n.lat !== null && n.lon !== null && !(n.lat === 0 && n.lon === 0);
    return [`${n.objectId}|${n.date}`, tagged ? nearSite(tagged) : recorded ? near(n.lat as number, n.lon as number) : byDefault];
  }));
  return (objectId, night) => here.get(`${objectId}|${night}`) ?? byDefault;
}

/** Every measured, gradable sub-frame shot at the site. `wanted` looks at the stored text first, to spare parsing it. */
export async function* measuredFramesAt(site: LocatedSite, wanted: (metricsJson: string) => boolean = () => true): AsyncGenerator<SiteFrame> {
  const timeZone = siteTimeZone(site);
  const isHere = nightsAtSite(site, stmts.nights.all());
  const ungraded = new Map<string, boolean>();
  let after = '';
  for (;;) {
    const page = stmts.frames.all(after, FRAMES_PER_TURN);
    for (const row of page) {
      const { objectId, fileName } = row;
      if (row.version !== FRAME_METRICS_VERSION || !objectId || !fileName || !wanted(row.metricsJson)) continue;
      const parsed = parseFilename(fileName);
      if (parsed.type !== 'sub') continue;
      const night = sessionDateForRow({ ...row, fileName });
      if (!night || !isHere(objectId, night)) continue;
      if (!ungraded.has(objectId)) ungraded.set(objectId, isUngradedObject(objectId));
      if (ungraded.get(objectId)) continue;
      let metrics: FrameMetrics | null = null;
      try { metrics = coerceMetrics(JSON.parse(row.metricsJson)); } catch { metrics = null; }
      if (!metrics) continue;
      yield { relPath: row.relPath, objectId, telescopeId: row.telescopeId, fileName, night, at: captureMs(row.captureDate, row.captureTime, timeZone), parsed, metrics };
    }
    if (page.length < FRAMES_PER_TURN) return;
    after = page[page.length - 1].relPath;
    await yieldTurn();
  }
}

/** A capture date and HHMMSS on the site's clock, as an instant. */
export function captureMs(date: string | null, hms: string | null, timeZone: string): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !hms || !/^\d{6}$/.test(hms)) return null;
  try {
    const t = zonedDateTimeToUtc(date, { hour: Number(hms.slice(0, 2)), minute: Number(hms.slice(2, 4)), second: Number(hms.slice(4, 6)) }, timeZone).getTime();
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

/** Everything an answer about a site's frames rests on: files, measurements, nights' places, sites, filter names. */
const stateNow = (): string => JSON.stringify([
  libraryChangeNumber(), frameAnalysisGeneration(), observingNightGroupingEnabled(), getFilterAliases(), stmts.nights.all(),
  getDefaultSite().id, listSites().map(s => [s.id, s.latitude, s.longitude, s.timezone]),
]);

/** A reading slower than this is not started again while files keep changing (see `keptPerSite`). */
const SLOW_MS = 500;
/** A slow answer is served for this many times as long as it took to make. */
const REST = 10;

/** Keeps one answer per site until the state above changes. Two requests at once share one reading. While an import or
 *  the frame analysis runs, the state moves with every file: a slow answer then rests, so readings never run back to back. */
export function keptPerSite<T>(work: (site: LocatedSite) => Promise<T>): (site: LocatedSite) => Promise<T> {
  const kept = new Map<string, { state: string; answer: Promise<T>; restsUntil: number }>();
  return site => {
    const hit = kept.get(site.id);
    const state = stateNow();
    if (hit && (hit.state === state || Date.now() < hit.restsUntil)) return hit.answer;
    const started = Date.now();
    const entry = { state, answer: work(site), restsUntil: 0 };
    kept.set(site.id, entry);
    entry.answer.then(() => {
      const took = Date.now() - started;
      if (took >= SLOW_MS) entry.restsUntil = Date.now() + took * REST;
    }, () => { if (kept.get(site.id) === entry) kept.delete(site.id); });
    return entry.answer;
  };
}

export const hasPosition = (site: ObservingSite): site is LocatedSite => site.latitude !== null && site.longitude !== null;
