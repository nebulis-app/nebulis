/**
 * A rig's trends across nights, from what Nebulis already holds, so slow problems show: dirty optics or collimation
 * drifting (star size and shape), dew on humid nights (soft and spotted frames against the humidity), a balance or
 * wind issue (guiding), and how focus follows temperature.
 *
 * - **Frames**: the stored Frame Analysis measurements of the telescope's sub-frames, ranked night by night as the
 *   night page ranks them, but only against the night itself (not the object's other nights), so a night's grade here
 *   can differ slightly from its own page. Star size is in arcseconds, so the trains of one telescope compare.
 * - **Weather**: the night's archive weather on its sessions (librarySessions).
 * - **Guiding and focus**: the ASIAIR's own logs (asiairGuideRuns, asiairEvents), for an ASIAIR rig.
 * - **Maintenance**: the telescope's log (telescopeMaintenance.ts).
 *
 * Nothing is measured or opened here: everything is read from the database.
 */
import db from './db.js';
import { getProfileById } from './telescopes.js';
import { getOpticalConfigsForProfile } from './telescopeOpticalConfigs.js';
import { resolveSessionOptics } from './library/sessionOptics.js';
import { sessionDateForRow } from './library/libraryFiles.js';
import { observingNightGroupingEnabled, parseFilename } from './telescopeFiles.js';
import { libraryChangeNumber } from './library/storedTotals.js';
import { isUngradedObject } from './ungradedObjects.js';
import { FRAME_METRICS_VERSION, type FrameMetrics } from './frameAnalysis/measure.js';
import { coerceMetrics } from './frameAnalysis/metricsRecord.js';
import { frameAnalysisGeneration } from './frameAnalysis/cache.js';
import { rankNight, type NightFrame } from './frameAnalysis/ranking.js';
import { listMaintenance, type MaintenanceEntry } from './telescopeMaintenance.js';

/** The flags counted per night: the ones a slow rig problem shows as. */
const COUNTED_FLAGS = ['soft', 'spots', 'clouds', 'trails'] as const;
type CountedFlag = typeof COUNTED_FLAGS[number];

export interface TrendFrames {
  /** Measured sub-frames. */
  count: number;
  /** Medians over the night's frames. */
  fwhmArcsec: number | null;
  elongation: number | null;
  stars: number | null;
  score: number | null;
  /** Frames graded bad. */
  bad: number;
  /** Frames carrying each flag. */
  flags: Record<CountedFlag, number>;
}

export interface TrendWeather {
  humidity: number | null;
  temperature: number | null;
  dewPoint: number | null;
}

export interface TrendGuiding {
  /** Total RMS in arcseconds, over the night's guide frames. */
  rmsArcsec: number;
  frames: number;
  dropped: number;
  /** Star lost, no star, settle failed. */
  losses: number;
}

/** One night through one optical train. Weather and guiding are the night's, so they repeat across its trains. */
export interface TrendNight {
  night: string;
  /** The optical configuration, when one applies. */
  configId: string | null;
  focalMm: number | null;
  frames: TrendFrames | null;
  weather: TrendWeather | null;
  guiding: TrendGuiding | null;
}

export interface FocusPoint {
  /** Where it comes from: the ASIAIR's Autorun log (the focuser's own temperature), or a Seestar session logged from Control
   *  (the forecast's air temperature for the site in that hour). */
  source: 'asiair' | 'seestar';
  night: string;
  /** The night's optical configuration: a reducer moves focus by thousands of steps, so each train has its own fit. */
  configId: string | null;
  at: string;
  position: number;
  temperatureC: number | null;
  /** The smallest star size on the autofocus curve, in the ASIAIR's own units. */
  bestSize: number | null;
}

/** Focuser position against temperature, by least squares: a temperature-compensation hint. */
export interface FocusFit {
  configId: string | null;
  /** Steps per degree. */
  slope: number;
  intercept: number;
  /** How well a line explains the points, 0 to 1. */
  r2: number;
  points: number;
}

export interface RigTrends {
  telescopeId: string;
  configs: Array<{ id: string; name: string; focalLengthMm: number }>;
  nights: TrendNight[];
  /** One fit per optical configuration with enough points. */
  focus: { points: FocusPoint[]; fits: FocusFit[] };
  maintenance: MaintenanceEntry[];
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const round = (v: number | null, digits: number): number | null => v === null ? null : Number(v.toFixed(digits));

interface FrameRow {
  relPath: string; metricsJson: string; version: number; telescopeId: string | null; objectId: string; fileName: string;
  captureDate: string | null; captureTime: string | null; sessionDateOverride: string | null;
}

const stmts = {
  /** One page of measured frames, of every telescope: the measurements are fewer than the files, often none. */
  frames: db.prepare<[string, number], FrameRow>(
    `SELECT fm.relPath, fm.metricsJson, fm.version, lf.telescopeId, lf.objectId, lf.fileName, lf.captureDate, lf.captureTime, lf.sessionDateOverride
       FROM frameMetrics fm LEFT JOIN libraryFiles lf ON lf.relPath = fm.relPath
      WHERE fm.relPath > ? ORDER BY fm.relPath LIMIT ?`,
  ),
  sessions: db.prepare<[string], { objectId: string; date: string; opticalConfigId: string | null; fileFocalMm: number | null }>(
    'SELECT objectId, date, opticalConfigId, fileFocalMm FROM librarySessions WHERE telescopeId = ?',
  ),
  weather: db.prepare<[string], { date: string; humidity: number | null; temperature: number | null; dewPoint: number | null }>(
    `SELECT date, AVG(humidity) AS humidity, AVG(temperature) AS temperature, AVG(dewPoint) AS dewPoint
       FROM librarySessions WHERE telescopeId = ? AND (humidity IS NOT NULL OR temperature IS NOT NULL) GROUP BY date`,
  ),
  guideRuns: db.prepare<[string], { night: string; rmsTotal: number | null; frames: number; dropped: number; counted: number }>(
    'SELECT night, rmsTotal, frames, dropped, counted FROM asiairGuideRuns WHERE telescopeId = ?',
  ),
  losses: db.prepare<[string], { night: string; n: number }>(
    `SELECT night, COUNT(*) AS n FROM asiairEvents
      WHERE telescopeId = ? AND type IN ('guide_lost', 'guide_no_star', 'guide_settle_failed') GROUP BY night`,
  ),
  focus: db.prepare<[string], { night: string; at: string; dataJson: string }>(
    "SELECT night, at, dataJson FROM asiairEvents WHERE telescopeId = ? AND type = 'autofocus' ORDER BY at",
  ),
  seestarFocus: db.prepare<[string], { sessionId: string; night: string; at: string }>(
    `SELECT e.sessionId, s.night, e.at FROM scopeLogEvents e JOIN scopeLogSessions s ON s.id = e.sessionId
      WHERE s.telescopeId = ? AND e.event = 'AutoFocus' AND e.state = 'complete' ORDER BY e.at`,
  ),
  sampleAfter: db.prepare<[string, string, string], { focuserPos: number; humidityPercent: number | null; dewPointC: number | null }>(
    `SELECT focuserPos, humidityPercent, dewPointC FROM scopeLogSamples
      WHERE sessionId = ? AND at >= ? AND at <= ? AND focuserPos IS NOT NULL ORDER BY at LIMIT 1`,
  ),
};

interface NightGroup { night: string; configId: string | null; frames: NightFrame[] }

/** Frames read between two turns of the event loop, so a large library does not hold up every other request. */
const FRAMES_PER_TURN = 500;
const yieldTurn = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

async function* measuredFrames(): AsyncGenerator<FrameRow> {
  let after = '';
  for (;;) {
    const page = stmts.frames.all(after, FRAMES_PER_TURN);
    yield* page;
    if (page.length < FRAMES_PER_TURN) return;
    after = page.at(-1)!.relPath;
    await yieldTurn();
  }
}

/** The telescope's measured sub-frames, grouped by night and optical train. */
async function frameGroups(telescopeId: string): Promise<NightGroup[]> {
  const configs = new Map([[telescopeId, getOpticalConfigsForProfile(telescopeId)]]);
  const chosen = new Map(stmts.sessions.all(telescopeId).map(s => [`${s.objectId}|${s.date}`, s.opticalConfigId]));
  const groups = new Map<string, NightGroup>();
  const ungraded = new Map<string, boolean>();
  for await (const row of measuredFrames()) {
    if (row.telescopeId !== telescopeId || row.version !== FRAME_METRICS_VERSION) continue;
    const parsed = parseFilename(row.fileName);
    if (parsed.type !== 'sub') continue;
    if (!ungraded.has(row.objectId)) ungraded.set(row.objectId, isUngradedObject(row.objectId));
    if (ungraded.get(row.objectId)) continue;
    const night = sessionDateForRow(row);
    if (!night) continue;
    let metrics: FrameMetrics | null = null;
    try { metrics = coerceMetrics(JSON.parse(row.metricsJson)); } catch { metrics = null; }
    if (!metrics) continue;
    const optics = resolveSessionOptics(telescopeId, { opticalConfigId: chosen.get(`${row.objectId}|${night}`) ?? null, fileFocalMm: metrics.rig.focal }, configs);
    const key = `${night}|${optics.configId ?? ''}`;
    let group = groups.get(key);
    if (!group) groups.set(key, group = { night, configId: optics.configId, frames: [] });
    group.frames.push({ filter: parsed.filter || null, exposure: parsed.exposure || null, metrics });
  }
  return [...groups.values()];
}

interface NightSummary { night: string; configId: string | null; focalMm: number | null; frames: TrendFrames }
/** Each telescope's nights, kept until a file, a measurement or an optical configuration changes. */
const nightCache = new Map<string, { state: string; nights: Promise<NightSummary[]> }>();

function frameNights(telescopeId: string): Promise<NightSummary[]> {
  const state = JSON.stringify([libraryChangeNumber(), frameAnalysisGeneration(), observingNightGroupingEnabled(),
    getOpticalConfigsForProfile(telescopeId), stmts.sessions.all(telescopeId)]);
  const hit = nightCache.get(telescopeId);
  if (hit?.state === state) return hit.nights;
  const nights = (async () => {
    const out: NightSummary[] = [];
    for (const g of await frameGroups(telescopeId)) {
      await yieldTurn();
      out.push({
        night: g.night,
        configId: g.configId,
        focalMm: round(median(g.frames.flatMap(f => f.metrics.rig.focal !== null ? [f.metrics.rig.focal] : [])), 0),
        frames: summarize(g.frames),
      });
    }
    return out;
  })();
  nightCache.set(telescopeId, { state, nights });
  nights.catch(() => { if (nightCache.get(telescopeId)?.nights === nights) nightCache.delete(telescopeId); });
  return nights;
}

function summarize(frames: NightFrame[]): TrendFrames {
  const { verdicts } = rankNight(frames, []);
  const flags = Object.fromEntries(COUNTED_FLAGS.map(f => [f, 0])) as Record<CountedFlag, number>;
  let bad = 0;
  for (const v of verdicts) {
    if (!v) continue;
    if (v.grade === 'bad') bad++;
    for (const f of v.flags) if ((COUNTED_FLAGS as readonly string[]).includes(f)) flags[f as CountedFlag]++;
  }
  const fwhm = frames.flatMap(f => f.metrics.fwhm !== null && f.metrics.rig.scale ? [f.metrics.fwhm * f.metrics.rig.scale] : []);
  return {
    count: frames.length,
    fwhmArcsec: round(median(fwhm), 2),
    elongation: round(median(frames.flatMap(f => f.metrics.elongation !== null ? [f.metrics.elongation] : [])), 3),
    stars: round(median(frames.map(f => f.metrics.starCount)), 0),
    score: round(median(verdicts.flatMap(v => v ? [v.score] : [])), 3),
    bad,
    flags,
  };
}

/** Least squares of position on temperature. Null below five points or under two degrees of spread. */
export function fitFocus(points: ReadonlyArray<{ position: number; temperatureC: number | null }>, configId: string | null = null): FocusFit | null {
  const pts = points.filter((p): p is { position: number; temperatureC: number } => p.temperatureC !== null);
  if (pts.length < 5) return null;
  const temps = pts.map(p => p.temperatureC);
  if (Math.max(...temps) - Math.min(...temps) < 2) return null;
  const n = pts.length;
  const mx = temps.reduce((a, b) => a + b, 0) / n;
  const my = pts.reduce((a, p) => a + p.position, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) {
    sxx += (p.temperatureC - mx) ** 2;
    sxy += (p.temperatureC - mx) * (p.position - my);
    syy += (p.position - my) ** 2;
  }
  const slope = sxy / sxx;
  const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy);
  return { configId, slope: Number(slope.toFixed(2)), intercept: Number((my - slope * mx).toFixed(1)), r2: Number(r2.toFixed(3)), points: n };
}

/** The optical configuration of each night the sessions say one for (chosen, or matched by the FITS focal length). */
function nightTrains(telescopeId: string): Map<string, string | null> {
  const configs = new Map([[telescopeId, getOpticalConfigsForProfile(telescopeId)]]);
  const byNight = new Map<string, Set<string | null>>();
  for (const s of stmts.sessions.all(telescopeId)) {
    const train = resolveSessionOptics(telescopeId, { opticalConfigId: s.opticalConfigId, fileFocalMm: s.fileFocalMm }, configs).configId;
    byNight.set(s.date, (byNight.get(s.date) ?? new Set()).add(train));
  }
  // A night shot through two trains says nothing about which one an autofocus was for.
  return new Map([...byNight].map(([night, trains]) => [night, trains.size === 1 ? [...trains][0]! : null]));
}

function focusPoints(telescopeId: string): FocusPoint[] {
  const trains = nightTrains(telescopeId);
  const out: FocusPoint[] = [];
  for (const row of stmts.focus.all(telescopeId)) {
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(row.dataJson) as Record<string, unknown>; } catch { continue; }
    if (typeof data.position !== 'number') continue;
    const curve = Array.isArray(data.curve) ? data.curve as Array<{ size?: unknown }> : [];
    const sizes = curve.flatMap(c => typeof c.size === 'number' && c.size > 0 ? [c.size] : []);
    out.push({
      source: 'asiair',
      night: row.night,
      configId: trains.get(row.night) ?? null,
      at: row.at,
      position: data.position,
      temperatureC: typeof data.temperatureC === 'number' ? data.temperatureC : null,
      bestSize: sizes.length ? Math.min(...sizes) : null,
    });
  }
  return [...out, ...seestarFocusPoints(telescopeId, trains)].sort((a, b) => a.at.localeCompare(b.at));
}

/** Guide runs shorter than this are calibration, a restart or settling: kept out of the night's RMS when it has longer ones. */
export const STEADY_GUIDE_FRAMES = 100;

/**
 * The night's guiding: the RMS pooled over its steady runs, weighted by their frames. The capture log pools every run, but
 * a few dozen frames after a restart can read 10 to 60″ and would drown a night guided at 1″ for hours.
 */
export function nightGuiding(
  runs: ReadonlyArray<{ night: string; rmsTotal: number | null; frames: number; dropped: number; counted: number }>,
  losses: ReadonlyMap<string, number> = new Map(),
): Map<string, TrendGuiding> {
  const byNight = new Map<string, typeof runs[number][]>();
  for (const r of runs) byNight.set(r.night, [...(byNight.get(r.night) ?? []), r]);
  const out = new Map<string, TrendGuiding>();
  for (const [night, list] of byNight) {
    const measured = list.filter(r => r.rmsTotal !== null && r.counted > 0);
    const steady = measured.filter(r => r.counted >= STEADY_GUIDE_FRAMES);
    const pool = steady.length ? steady : measured;
    const counted = pool.reduce((sum, r) => sum + r.counted, 0);
    if (counted === 0) continue;
    const rms = Math.sqrt(pool.reduce((sum, r) => sum + r.counted * r.rmsTotal! ** 2, 0) / counted);
    out.set(night, {
      rmsArcsec: Number(rms.toFixed(2)),
      frames: list.reduce((sum, r) => sum + r.frames, 0),
      dropped: list.reduce((sum, r) => sum + r.dropped, 0),
      losses: losses.get(night) ?? 0,
    });
  }
  return out;
}

/**
 * The air temperature from the dew point and the relative humidity, by the Magnus formula the forecast's dew point is computed
 * with (Open-Meteo), so the two forecast figures a Seestar log keeps give back the forecast temperature. Null when either is missing.
 */
export function temperatureFromDewPoint(dewPointC: number | null, humidityPercent: number | null): number | null {
  if (dewPointC === null || humidityPercent === null || humidityPercent <= 0 || humidityPercent > 100) return null;
  const b = 17.625;
  const c = 243.04;
  const k = (b * dewPointC) / (c + dewPointC) - Math.log(humidityPercent / 100);
  return Number(((c * k) / (b - k)).toFixed(1));
}

/** How long after an autofocus completes the scope's next reading still tells where it left the focuser. */
const SEESTAR_SAMPLE_WINDOW_MS = 10 * 60_000;

/**
 * A Seestar's autofocus runs, from the sessions logged on its Control page: each completed autofocus, with the focuser position the next
 * reading gave, against the forecast air temperature of that hour. Nothing for a night not logged from Control.
 */
function seestarFocusPoints(telescopeId: string, trains: Map<string, string | null>): FocusPoint[] {
  const out: FocusPoint[] = [];
  for (const e of stmts.seestarFocus.all(telescopeId)) {
    const until = new Date(Date.parse(e.at) + SEESTAR_SAMPLE_WINDOW_MS).toISOString();
    const sample = stmts.sampleAfter.get(e.sessionId, e.at, until);
    if (!sample) continue;
    out.push({
      source: 'seestar',
      night: e.night,
      configId: trains.get(e.night) ?? null,
      at: e.at,
      position: sample.focuserPos,
      temperatureC: temperatureFromDewPoint(sample.dewPointC, sample.humidityPercent),
      bestSize: null,
    });
  }
  return out;
}

const cache = new Map<string, { generation: number; at: number; trends: RigTrends }>();
const CACHE_MS = 60_000;

/** The telescope's trends, or null when there is no such telescope. Cached a minute, and until a frame is measured. */
export async function rigTrends(telescopeId: string, now = Date.now()): Promise<RigTrends | null> {
  if (!getProfileById(telescopeId)) return null;
  const hit = cache.get(telescopeId);
  const maintenance = listMaintenance(telescopeId);
  if (hit && hit.generation === frameAnalysisGeneration() && now - hit.at < CACHE_MS) return { ...hit.trends, maintenance };

  // Read before the work: a frame measured while it runs makes this answer stale, not current.
  const generation = frameAnalysisGeneration();
  const weather = new Map(stmts.weather.all(telescopeId).map(w => [w.date, {
    humidity: round(w.humidity, 0), temperature: round(w.temperature, 1), dewPoint: round(w.dewPoint, 1),
  }]));
  const losses = new Map(stmts.losses.all(telescopeId).map(l => [l.night, l.n]));
  const guiding = nightGuiding(stmts.guideRuns.all(telescopeId), losses);

  const nights: TrendNight[] = (await frameNights(telescopeId))
    .map(n => ({ ...n, weather: weather.get(n.night) ?? null, guiding: guiding.get(n.night) ?? null }));
  // A night guided (or with weather) but with no measured frame still counts.
  const seen = new Set(nights.map(n => n.night));
  for (const night of new Set([...guiding.keys()])) {
    if (!seen.has(night)) nights.push({ night, configId: null, focalMm: null, frames: null, weather: weather.get(night) ?? null, guiding: guiding.get(night) ?? null });
  }
  nights.sort((a, b) => a.night.localeCompare(b.night) || (a.configId ?? '').localeCompare(b.configId ?? ''));

  const points = focusPoints(telescopeId);
  const trends: RigTrends = {
    telescopeId,
    configs: getOpticalConfigsForProfile(telescopeId).map(c => ({ id: c.id, name: c.name, focalLengthMm: c.focalLengthMm })),
    nights,
    focus: {
      points,
      fits: [...new Set(points.map(p => p.configId))].flatMap(c => fitFocus(points.filter(p => p.configId === c), c) ?? []),
    },
    maintenance,
  };
  cache.set(telescopeId, { generation, at: now, trends });
  return trends;
}
