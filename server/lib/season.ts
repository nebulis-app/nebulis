/**
 * A season of imaging, looked back on: hours by month, telescope and filter, the objects imaged and finished, clear
 * nights against nights lost to weather, the best nights and the pictures that came out of it.
 *
 * Built from the library alone. Nights, hours, filters and telescopes come from the night record
 * (library/nightRecord.ts). Every night on record counts as a night out, also one logged by hand or left without a
 * picture; the hours are those of the nights with a picture, as on the object pages. The weather is the night record the Forecast
 * keeps, filled in from the Open-Meteo archive for nights the server did not see. Nothing here is typed by the user,
 * and nothing returned says where the site is.
 */
import db from './db.js';
import { readObjectNights } from './library/nightRecord.js';
import { getFolderName, IS_USER_PROCESSED_SQL, LIBRARY_API_BASE } from './library/objects.js';
import { getGalleryImageRow } from './library/gallery.js';
import { STARTRAILS_OBJECT_TYPE } from './library/dwarfStartrails.js';
import { processedGridUrl, processedViewUrl } from './library/processed.js';
import { isDwarfThumbnailPreviewName } from './library/dwarfRestack.js';
import { isDwarfInternalArtifact } from './library/importFilter.js';
import { ownPictures } from './ownPictures.js';
import { momentsOf, previousRange, type Moment, type NightTotal, type PreviousRange } from './seasonLookBack.js';
import { getAllProfiles } from './telescopes.js';
import { getActiveSite } from './observingSites.js';
import { forecastSiteKey, type ForecastHour } from './forecastCache.js';
import { listNightConditions, recordArchiveNight, type NightConditions } from './nightConditions.js';
import { openMeteoHourly } from './openMeteo.js';
import { addDaysToDateKey, timeZoneOrLocal, zonedDateTimeToUtc } from './timezone.js';
import { OBSERVING_NIGHT_ROLLOVER_HOUR, observingNightDateKey } from './telescopeFiles.js';

export const SEASON_MAX_DAYS = 3660;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Average cloud over the dark hours at or under this is a clear night; at or over CLOUDY_FROM, one lost to weather. */
export const CLEAR_UP_TO = 30;
export const CLOUDY_FROM = 70;

export type NightSky = 'clear' | 'mixed' | 'cloudy';

export function skyOf(avgCloud: number): NightSky {
  if (avgCloud <= CLEAR_UP_TO) return 'clear';
  if (avgCloud >= CLOUDY_FROM) return 'cloudy';
  return 'mixed';
}

export interface SeasonObject {
  objectId: string;
  name: string;
  catalogId: string | null;
  type: string | null;
  exposureSec: number;
  frames: number;
  nights: number;
  firstNight: string;
  lastNight: string;
  /** First imaged this season: no night of it before `from`. */
  isNew: boolean;
  /** A processed picture of it was added this season. */
  finished: boolean;
  /** The user's own picture of it, else the object's library thumbnail. */
  thumbnailUrl: string;
  /** The same picture, larger. */
  previewUrl: string;
  /** The picture is a catalog photo, because the user has none of their own. */
  isReference: boolean;
}

export interface SeasonNight {
  night: string;
  exposureSec: number;
  frames: number;
  objects: { objectId: string; name: string }[];
  telescopeIds: string[];
  /** The night's score (the same 0-100 the Forecast shows) and average cloud, when its weather is known. */
  score: number | null;
  avgCloud: number | null;
  moonIllum: number | null;
}

export interface SeasonImage {
  id: string;
  objectId: string;
  objectName: string;
  title: string;
  addedAt: string;
  /** Null for a format with no renderer (XISF, PSD, RAW). */
  url: string | null;
  /** The same picture, full width. Null with `url`. */
  previewUrl: string | null;
  /** Library path, which a favorite is kept under. */
  path: string;
}

export interface SeasonSummary {
  from: string;
  to: string;
  totals: {
    exposureSec: number;
    frames: number;
    nights: number;
    /** Of these nights, those that add no hours: nothing on record says how long was shot, or no picture is left. */
    nightsWithoutTime: number;
    objects: number;
    newObjects: number;
    finishedObjects: number;
    /** Of the finished ones, those with no night in the range (imaged earlier, processed now). */
    finishedNotImaged: number;
    images: number;
  };
  /** Sub-frames whose headers could not be read, so the hours may be low. */
  unreadableFrames: number;
  /** Every month of the range, empty ones included, so the chart has no gaps. */
  months: { month: string; exposureSec: number; nights: number }[];
  byTelescope: { telescopeId: string | null; name: string | null; exposureSec: number; nights: number }[];
  byFilter: { filter: string | null; exposureSec: number; frames: number }[];
  objects: SeasonObject[];
  /** Nights with hours on record, best first: by score where the weather is known, then by hours. At most 10. */
  bestNights: SeasonNight[];
  weather: {
    /** Nights of the range whose weather is known (up to the last finished night). */
    known: number;
    /** Nights of the range so far. */
    nights: number;
    clearImaged: number;
    clearMissed: number;
    mixedImaged: number;
    mixedMissed: number;
    cloudyImaged: number;
    cloudy: number;
    /** Imaged nights whose weather is not known. */
    imagedUnknown: number;
  };
  images: SeasonImage[];
  /** The totals of the period before (see `previousRange`), or null when nothing was imaged then. */
  previous: (PreviousRange & { exposureSec: number; nights: number; objects: number }) | null;
  moments: (Moment & { objectName: string })[];
}

export class SeasonRangeError extends Error {}

/** Checks a requested range. `to` may be ahead of today: the nights still to come simply count nothing yet. */
export function resolveRange(from: unknown, to: unknown): { from: string; to: string } {
  if (typeof from !== 'string' || typeof to !== 'string' || !DATE_KEY.test(from) || !DATE_KEY.test(to)) {
    throw new SeasonRangeError('from and to must be dates (YYYY-MM-DD)');
  }
  // Shifting by no days normalizes the key, so 31 February comes back as another date.
  const real = (key: string) => !Number.isNaN(Date.parse(`${key}T00:00:00Z`)) && addDaysToDateKey(key, 0) === key;
  if (!real(from) || !real(to)) {
    throw new SeasonRangeError('from and to must be real dates');
  }
  if (from > to) throw new SeasonRangeError('from must not be after to');
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days > SEASON_MAX_DAYS) throw new SeasonRangeError(`a season spans at most ${SEASON_MAX_DAYS} days`);
  return { from, to };
}

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const [ty, tm] = to.slice(0, 7).split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

function nightsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let n = from; n <= to; n = addDaysToDateKey(n, 1)) out.push(n);
  return out;
}

const stmts = {
  objects: db.prepare<[], { objectId: string; objectName: string | null; catalogId: string | null; objectType: string | null }>(
    'SELECT objectId, objectName, catalogId, objectType FROM libraryObjects WHERE deleted = 0',
  ),
  sessions: db.prepare<[], { objectId: string; date: string; telescopeId: string | null }>(
    'SELECT objectId, date, telescopeId FROM librarySessions',
  ),
  // Dated by when the picture was first added. A stack, a Dwarf's own or one made here, is not a processed picture yet.
  images: db.prepare<[string, string], { id: string; objectId: string; title: string; originalName: string; filename: string; uploadedAt: string; addedAt: string }>(
    `SELECT p.id, p.objectId, p.title, p.originalName, p.filename, p.uploadedAt, COALESCE(p.createdAt, p.uploadedAt) AS addedAt
       FROM sessionProcessedImages p JOIN libraryObjects o ON o.objectId = p.objectId AND o.deleted = 0
      WHERE p.${IS_USER_PROCESSED_SQL}
        AND COALESCE(p.createdAt, p.uploadedAt) >= ? AND COALESCE(p.createdAt, p.uploadedAt) < ?
      ORDER BY addedAt`,
  ),
};

interface SeasonPart { filter: string | null; telescopeId: string | null; frames: number; exposureSec: number }
/** Object, night, and what that night adds to the totals. A night can add nothing. */
type NightlyRows = Map<string, Map<string, SeasonPart[]>>;
interface Integration { nightly: NightlyRows; unreadableFrames: number }

/** Every object's nights, from the night record. */
async function readIntegration(): Promise<Integration> {
  const nightly: NightlyRows = new Map();
  let unreadableFrames = 0;
  for (const { objectId } of stmts.objects.all()) {
    // Cached totals resolve without ever leaving the microtask queue, so give other requests their turn here.
    await new Promise<void>(resolve => setImmediate(resolve));
    const { nights, unreadable } = await readObjectNights(objectId);
    unreadableFrames += unreadable;
    const byNight = new Map(nights.filter(n => n.night !== 'unknown').map(n => [
      n.night,
      n.state === 'pictured'
        ? n.parts.map(p => ({ filter: p.filter, telescopeId: p.telescopeId, frames: p.shotFrames, exposureSec: p.shotSec }))
        : [],
    ]));
    if (byNight.size > 0) nightly.set(objectId, byNight);
  }
  return { nightly, unreadableFrames };
}

let integrationInFlight: Promise<Integration> | null = null;

/** One pass over the library at a time, whatever ranges are being asked for. */
function nightlyIntegration(): Promise<Integration> {
  integrationInFlight ??= readIntegration().finally(() => { integrationInFlight = null; });
  return integrationInFlight;
}

/** The weather of each night of the range at the active site, the archive (what happened) before the forecast. */
function weatherByNight(from: string, to: string): Map<string, NightConditions> {
  const site = getActiveSite();
  if (site.latitude == null || site.longitude == null) return new Map();
  const out = new Map<string, NightConditions>();
  for (const row of listNightConditions(forecastSiteKey(site.latitude, site.longitude), from, to)) {
    if (!out.has(row.night) || row.source === 'archive') out.set(row.night, row);
  }
  return out;
}

const ARCHIVE_VARS = [
  'cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high',
  'relative_humidity_2m', 'temperature_2m', 'dew_point_2m', 'wind_speed_10m',
] as const;

/** The archive lags real time by a few days; nights newer than this are left to the forecast snapshots. */
const ARCHIVE_LAG_DAYS = 6;
/** One archive request covers at most this many days. */
const ARCHIVE_CHUNK_DAYS = 366;

/** How long a range the archive answered for is left alone, and how long after a failed request. */
const ARCHIVE_RETRY_MS = 6 * 3600_000;
const ARCHIVE_FAILED_RETRY_MS = 5 * 60_000;

/** `unavailable`: the archive could not be asked or its answer could not be kept. `no-site`: nowhere to ask about. */
export type WeatherStatus = 'ok' | 'unavailable' | 'no-site';
export interface Backfill { recorded: number; status: WeatherStatus }

/** Kept in memory: a restart is a fine time to try again. */
const archiveAsked = new Map<string, { until: number; status: WeatherStatus }>();
const archiveInFlight = new Map<string, Promise<Backfill>>();

export function resetArchiveAttempts(): void {
  archiveAsked.clear();
}

/** The archive's hours as forecast hours. An hour with a value missing is dropped rather than read as zero. */
function archiveHours(data: NonNullable<Awaited<ReturnType<typeof openMeteoHourly>>>): ForecastHour[] {
  const s = data.series;
  const hours: ForecastHour[] = [];
  data.time.forEach((t, i) => {
    const v = ARCHIVE_VARS.map(name => s[name]?.[i]);
    if (v.some(x => x == null)) return;
    const [cloud, low, mid, high, humidity, temperature, dewPoint, wind] = v as number[];
    hours.push({
      time: `${t}:00.000Z`,
      cloudCover: cloud, cloudCoverLow: low, cloudCoverMid: mid, cloudCoverHigh: high,
      humidity, temperature, dewPoint, wind,
      seeing: null, transparency: null, visibility: null, precipProb: 0, jetStream: null, cape: null,
    });
  });
  return hours.sort((a, b) => a.time.localeCompare(b.time));
}

async function fetchArchive(lat: number, lon: number, tz: string, siteKey: string, missing: string[]): Promise<Backfill> {
  let recorded = 0;
  const failed = (what: string, err?: unknown): Backfill => {
    console.warn(`[season] ${what}`, err ?? '');
    return { recorded, status: 'unavailable' };
  };
  const last = missing[missing.length - 1];
  for (let start = missing[0]; start <= last;) {
    const chunkEnd = [addDaysToDateKey(start, ARCHIVE_CHUNK_DAYS - 1), last].sort()[0];
    const wanted = missing.filter(n => n >= start && n <= chunkEnd);
    start = addDaysToDateKey(chunkEnd, 1);
    if (wanted.length === 0) continue;
    const span = `${wanted[0]} to ${wanted[wanted.length - 1]}`;
    let data: Awaited<ReturnType<typeof openMeteoHourly>>;
    try {
      data = await openMeteoHourly(lat, lon, {
        vars: [...ARCHIVE_VARS],
        startDate: wanted[0],
        endDate: addDaysToDateKey(wanted[wanted.length - 1], 1),
        archive: true,
        timeoutMs: 20_000,
        // UTC hours: converting a year of local hours one by one takes seconds.
        timezone: 'GMT',
      });
    } catch (err) {
      return failed(`Could not fetch the archive weather for ${span}:`, err);
    }
    if (!data) return failed(`The weather archive refused the request for ${span}.`);
    try {
      const hours = archiveHours(data);
      // Each night only needs its own hours; cut them once rather than scanning the year per night. From
      // midnight UTC on its date to midnight two days on holds sunset to sunrise at any longitude.
      let i = 0;
      // One transaction for the whole batch: a year is ~365 rows, and a commit each is seconds on a slow disk.
      db.transaction(() => {
        for (const night of wanted) {
          const lo = `${night}T00:00`;
          const hi = `${addDaysToDateKey(night, 2)}T00:00`;
          while (i < hours.length && hours[i].time < lo) i++;
          let j = i;
          while (j < hours.length && hours[j].time < hi) j++;
          if (recordArchiveNight({ siteKey, night, lat, lon, timezone: tz, hours: hours.slice(i, j) })) recorded++;
        }
      })();
    } catch (err) {
      return failed(`Could not keep the archive weather for ${span}:`, err);
    }
  }
  return { recorded, status: 'ok' };
}

/**
 * Fill in, from the Open-Meteo archive, the weather of the range's nights the server has no record of. One request
 * per year of missing nights; a night stays unknown when the archive has nothing for it. A failed request is
 * reported in `status`: the season is still worth showing without its weather.
 */
export async function backfillSeasonWeather(from: string, to: string, today: string): Promise<Backfill> {
  const site = getActiveSite();
  if (site.latitude == null || site.longitude == null) return { recorded: 0, status: 'no-site' };
  const lat = site.latitude, lon = site.longitude;
  const last = [to, addDaysToDateKey(today, -ARCHIVE_LAG_DAYS)].sort()[0];
  if (last < from) return { recorded: 0, status: 'ok' };
  const have = weatherByNight(from, last);
  const missing = nightsBetween(from, last).filter(n => !have.has(n));
  if (missing.length === 0) return { recorded: 0, status: 'ok' };

  const siteKey = forecastSiteKey(lat, lon);
  const key = `${siteKey}|${missing[0]}|${missing[missing.length - 1]}|${missing.length}`;
  // A second page load while the archive is still answering waits for the same answer.
  const running = archiveInFlight.get(key);
  if (running) return running;
  const asked = archiveAsked.get(key);
  if (asked && Date.now() < asked.until) return { recorded: 0, status: asked.status };

  const request = fetchArchive(lat, lon, timeZoneOrLocal(site.timezone), siteKey, missing).then(result => {
    archiveAsked.set(key, { until: Date.now() + (result.status === 'ok' ? ARCHIVE_RETRY_MS : ARCHIVE_FAILED_RETRY_MS), status: result.status });
    if (archiveAsked.size > 200) archiveAsked.delete(archiveAsked.keys().next().value as string);
    if (result.recorded > 0) invalidateSeasonMemo();
    return result;
  }).finally(() => archiveInFlight.delete(key));
  archiveInFlight.set(key, request);
  return request;
}

/** Today's observing night at the active site, the last night a season can hold. */
export function currentNight(now = new Date()): string {
  return observingNightDateKey(now, timeZoneOrLocal(getActiveSite().timezone));
}

const MEMO_MS = 60_000;
const memo = new Map<string, { at: number; value: SeasonSummary }>();
/** Raised on every invalidation, so a season computed across one is not kept. */
let memoGeneration = 0;

export function invalidateSeasonMemo(): void {
  memoGeneration++;
  memo.clear();
}

export async function buildSeason(from: string, to: string, today: string): Promise<SeasonSummary> {
  const site = getActiveSite();
  const key = `${from}|${to}|${today}|${site.latitude}|${site.longitude}|${site.timezone}`;
  const cached = memo.get(key);
  if (cached && Date.now() - cached.at < MEMO_MS) return cached.value;
  const generation = memoGeneration;
  const value = await computeSeason(from, to, today);
  if (generation === memoGeneration) memo.set(key, { at: Date.now(), value });
  if (memo.size > 20) memo.delete(memo.keys().next().value as string);
  return value;
}

async function computeSeason(from: string, to: string, today: string): Promise<SeasonSummary> {
  const meta = new Map(stmts.objects.all().map(o => [o.objectId, o]));
  const telescopeOf = new Map(stmts.sessions.all().map(s => [`${s.objectId}|${s.date}`, s.telescopeId]));
  const telescopeName = new Map(getAllProfiles().map(p => [p.id, p.name]));
  const sessionTelescope = (objectId: string, night: string) => telescopeOf.get(`${objectId}|${night}`) ?? null;
  /** The telescopes that shot an object's night. A file that names none counts for the one its session names. */
  const telescopesOf = (objectId: string, night: string, parts: SeasonPart[]): (string | null)[] =>
    [...new Set(parts.length > 0 ? parts.map(p => p.telescopeId ?? sessionTelescope(objectId, night)) : [sessionTelescope(objectId, night)])];
  const nameOf = (id: string) => meta.get(id)?.objectName || meta.get(id)?.catalogId || id;

  // A picture belongs to the observing night it was added on, at the site: nights roll over in the morning.
  const zone = timeZoneOrLocal(getActiveSite().timezone);
  const nightStart = (key: string) => zonedDateTimeToUtc(key, { hour: OBSERVING_NIGHT_ROLLOVER_HOUR }, zone).toISOString();
  const images: SeasonImage[] = stmts.images.all(nightStart(from), nightStart(addDaysToDateKey(to, 1)))
    .filter(r => !isDwarfThumbnailPreviewName(r.originalName) && !isDwarfInternalArtifact(r.originalName))
    .map(r => ({
      id: r.id,
      objectId: r.objectId,
      objectName: nameOf(r.objectId),
      title: r.title || r.originalName,
      addedAt: r.addedAt,
      url: processedGridUrl(getFolderName(r.objectId), r.filename, r.uploadedAt),
      previewUrl: processedViewUrl(getFolderName(r.objectId), r.filename, r.uploadedAt),
      path: `${getFolderName(r.objectId)}/processed/${r.filename}`,
    }));
  const finishedIds = new Set(images.map(i => i.objectId));

  const months = new Map(monthsBetween(from, to).map(m => [m, { month: m, exposureSec: 0, nights: new Set<string>() }]));
  const telescopes = new Map<string, { telescopeId: string | null; exposureSec: number; nights: Set<string> }>();
  const telescope = (telescopeId: string | null) => {
    const row = telescopes.get(telescopeId ?? '') ?? { telescopeId, exposureSec: 0, nights: new Set<string>() };
    telescopes.set(telescopeId ?? '', row);
    return row;
  };
  const filters = new Map<string, { filter: string | null; exposureSec: number; frames: number }>();
  const nights = new Map<string, SeasonNight>();
  const objects: SeasonObject[] = [];

  const { nightly, unreadableFrames } = await nightlyIntegration();
  const imaged = [...nightly].filter(([, byNight]) => [...byNight.keys()].some(n => n >= from && n <= to)).map(([id]) => id);
  const own = await ownPictures(imaged);
  for (const [objectId, byNight] of nightly) {
    const all = [...byNight.keys()].sort();
    const inRange = all.filter(n => n >= from && n <= to);
    if (inRange.length === 0) continue;
    let objectSec = 0, objectFrames = 0;
    for (const night of inRange) {
      const parts = byNight.get(night) ?? [];
      let nightSec = 0, nightFrames = 0;
      for (const telescopeId of telescopesOf(objectId, night, parts)) telescope(telescopeId).nights.add(night);
      for (const f of parts) {
        nightSec += f.exposureSec;
        nightFrames += f.frames;
        telescope(f.telescopeId ?? sessionTelescope(objectId, night)).exposureSec += f.exposureSec;
        const fk = f.filter ?? '';
        const fr = filters.get(fk) ?? { filter: f.filter, exposureSec: 0, frames: 0 };
        fr.exposureSec += f.exposureSec;
        fr.frames += f.frames;
        filters.set(fk, fr);
      }
      objectSec += nightSec;
      objectFrames += nightFrames;
      const month = months.get(night.slice(0, 7));
      if (month) { month.exposureSec += nightSec; month.nights.add(night); }
      const n = nights.get(night) ?? { night, exposureSec: 0, frames: 0, objects: [], telescopeIds: [], score: null, avgCloud: null, moonIllum: null };
      n.exposureSec += nightSec;
      n.frames += nightFrames;
      n.objects.push({ objectId, name: nameOf(objectId) });
      for (const id of telescopesOf(objectId, night, parts)) if (id && !n.telescopeIds.includes(id)) n.telescopeIds.push(id);
      nights.set(night, n);
    }
    const m = meta.get(objectId);
    const thumbnailUrl = `${LIBRARY_API_BASE}/objects/${encodeURIComponent(objectId)}/thumbnail`;
    const picture = own.get(objectId);
    // Built-in artwork is a drawing, not a photo of the object.
    const isArtwork = m?.objectType === STARTRAILS_OBJECT_TYPE || !!getGalleryImageRow(objectId).galleryImage?.startsWith('builtin:');
    objects.push({
      objectId,
      name: nameOf(objectId),
      catalogId: m?.catalogId ?? null,
      type: m?.objectType ?? null,
      exposureSec: Math.round(objectSec),
      frames: objectFrames,
      nights: inRange.length,
      firstNight: inRange[0],
      lastNight: inRange[inRange.length - 1],
      isNew: all[0] >= from,
      finished: finishedIds.has(objectId),
      thumbnailUrl: picture?.url ?? thumbnailUrl,
      previewUrl: picture?.previewUrl ?? thumbnailUrl,
      isReference: !picture && !isArtwork,
    });
  }
  objects.sort((a, b) => b.exposureSec - a.exposureSec || a.name.localeCompare(b.name));

  const lastNight = [to, today].sort()[0];
  const weather = weatherByNight(from, lastNight);
  const w = { known: 0, nights: 0, clearImaged: 0, clearMissed: 0, mixedImaged: 0, mixedMissed: 0, cloudyImaged: 0, cloudy: 0, imagedUnknown: 0 };
  if (lastNight >= from) {
    for (const night of nightsBetween(from, lastNight)) {
      w.nights++;
      const imaged = nights.has(night);
      const row = weather.get(night);
      if (!row) { if (imaged) w.imagedUnknown++; continue; }
      w.known++;
      const key = ({
        clear: imaged ? 'clearImaged' : 'clearMissed',
        mixed: imaged ? 'mixedImaged' : 'mixedMissed',
        cloudy: imaged ? 'cloudyImaged' : 'cloudy',
      } as const)[skyOf(row.avgCloud)];
      w[key]++;
    }
  }
  for (const n of nights.values()) {
    const row = weather.get(n.night);
    if (row) { n.score = row.nightScore; n.avgCloud = row.avgCloud; n.moonIllum = row.moonIllum; }
    n.exposureSec = Math.round(n.exposureSec);
  }
  // A night that adds no hours (one logged by hand, or only the Sun) has nothing to be best at.
  const bestNights = [...nights.values()]
    .filter(n => n.exposureSec > 0)
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.exposureSec - a.exposureSec || a.night.localeCompare(b.night))
    .slice(0, 10);

  // Every night on record, in and out of the period: the moments and the comparison both need what came before.
  const allNights = new Map<string, NightTotal & { mostSec: number }>();
  const before = previousRange(from, to, today);
  const earlier = { exposureSec: 0, nights: new Set<string>(), objects: new Set<string>() };
  for (const [objectId, byNight] of nightly) {
    for (const [night, rows] of byNight) {
      const sec = rows.reduce((s, r) => s + r.exposureSec, 0);
      const total = allNights.get(night) ?? { night, exposureSec: 0, telescopeIds: [], objectId, mostSec: 0 };
      total.exposureSec += sec;
      if (sec > total.mostSec) { total.mostSec = sec; total.objectId = objectId; }
      for (const id of telescopesOf(objectId, night, rows)) if (id && !total.telescopeIds.includes(id)) total.telescopeIds.push(id);
      allNights.set(night, total);
      if (before && night >= before.from && night <= before.to) {
        earlier.exposureSec += sec;
        earlier.nights.add(night);
        earlier.objects.add(objectId);
      }
    }
  }
  return {
    previous: before && earlier.nights.size > 0
      ? { ...before, exposureSec: Math.round(earlier.exposureSec), nights: earlier.nights.size, objects: earlier.objects.size }
      : null,
    moments: momentsOf([...allNights.values()], from, to, id => telescopeName.get(id)).map(m => ({ ...m, objectName: nameOf(m.objectId) })),
    from,
    to,
    totals: {
      exposureSec: objects.reduce((s, o) => s + o.exposureSec, 0),
      frames: objects.reduce((s, o) => s + o.frames, 0),
      nights: nights.size,
      nightsWithoutTime: [...nights.values()].filter(n => n.exposureSec === 0).length,
      objects: objects.length,
      newObjects: objects.filter(o => o.isNew).length,
      finishedObjects: finishedIds.size,
      finishedNotImaged: finishedIds.size - objects.filter(o => o.finished).length,
      images: images.length,
    },
    unreadableFrames,
    months: [...months.values()].map(m => ({ month: m.month, exposureSec: Math.round(m.exposureSec), nights: m.nights.size })),
    byTelescope: [...telescopes.values()]
      .map(t => ({ telescopeId: t.telescopeId, name: t.telescopeId ? telescopeName.get(t.telescopeId) ?? null : null, exposureSec: Math.round(t.exposureSec), nights: t.nights.size }))
      .sort((a, b) => b.exposureSec - a.exposureSec),
    byFilter: [...filters.values()]
      .map(f => ({ ...f, exposureSec: Math.round(f.exposureSec) }))
      .sort((a, b) => b.exposureSec - a.exposureSec),
    objects,
    bestNights,
    weather: w,
    images,
  };
}
