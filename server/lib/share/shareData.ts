/**
 * What a share page shows, built from the library and projected down to what may leave the server.
 *
 * Nothing here carries a site's coordinates, a file name or path, a telescope's address or credentials: the page is
 * built from this object alone (sharePage.ts), so a field that is not in `SharePageData` cannot reach a visitor. The
 * Moon is given as its phase, which needs no location, never its altitude, which would.
 */
import SunCalc from 'suncalc';
import { getProcessedImageRecord, type ProcessedImageRecord } from '../library/processed.js';
import { getProcessingRun, getRunDates } from '../library/processingRuns.js';
import { stmts as objectStmts } from '../library/objects.js';
import { getIntegrationBreakdown } from '../library/integration.js';
import { resolveSessionOptics } from '../library/sessionOptics.js';
import { getOpticalConfigsForProfile, type TelescopeOpticalConfig } from '../telescopeOpticalConfigs.js';
import { getProfileById } from '../telescopes.js';
import { parseWcs, pixelToSky, type Wcs } from '../annotate/wcs.js';
import db from '../db.js';
import type { Share, ShareBlock } from './shares.js';

export interface ShareAcquisitionRow {
  /** Filter name, or null for no filter. */
  filter: string | null;
  frames: number;
  exposureSec: number;
}

export interface ShareNight {
  date: string;
  /** Session weather where it was recorded: air temperature, cloud cover and humidity. */
  temperatureC: number | null;
  cloudCoverPct: number | null;
  humidityPct: number | null;
  /** The Moon's illuminated fraction that night, 0–100. */
  moonPct: number;
}

export interface ShareGear {
  /** The telescope's name as the owner gave it, and its model. Never its address. */
  telescope: string;
  model: string | null;
  /** The optical configuration used ("0.8x reducer") and its focal length. */
  optics: string | null;
  focalLengthMm: number | null;
}

export interface ShareSky {
  /** Centre of the image, degrees. */
  raDeg: number;
  decDeg: number;
  widthDeg: number;
  heightDeg: number;
  scaleArcsec: number;
  /** Where the image's top points, east of north, degrees. */
  upDeg: number;
}

export interface SharePageData {
  title: string;
  object: { name: string; catalogId: string | null; type: string | null; constellation: string | null };
  nights: ShareNight[];
  /** Only the blocks the owner kept; a hidden block is null, so it cannot be shown by mistake. */
  acquisition: { rows: ShareAcquisitionRow[]; frames: number; exposureSec: number } | null;
  gear: ShareGear[] | null;
  sky: ShareSky | null;
  conditions: ShareNight[] | null;
  processing: { software: string | null; notes: string | null } | null;
  note: string;
  imageWidth: number | null;
  imageHeight: number | null;
}

const wcsStmt = db.prepare<[string], { wcsJson: string }>('SELECT wcsJson FROM fileWcs WHERE relPath = ?');

/** The nights an image was made from: its own night, its run's nights, or every night of the object. */
export function imageNights(record: Pick<ProcessedImageRecord, 'objectId' | 'date' | 'runId'>): string[] {
  if (record.date) return [record.date];
  const run = getRunDates(record.runId);
  if (run && run.length > 0) return run;
  return objectStmts.getSessions.all(record.objectId).map(s => s.date);
}

function moonPct(date: string): number {
  // Midnight after the evening the night is named for: the phase changes too slowly for the hour to matter.
  const mid = new Date(`${date}T23:59:00Z`);
  return Math.round(SunCalc.getMoonIllumination(mid).fraction * 100);
}

/** Angular position of `to` seen from `from`, east of north, degrees. */
function positionAngle(from: { raDeg: number; decDeg: number }, to: { raDeg: number; decDeg: number }): number {
  const r = Math.PI / 180;
  const dRa = (to.raDeg - from.raDeg) * r;
  const y = Math.sin(dRa) * Math.cos(to.decDeg * r);
  const x = Math.cos(from.decDeg * r) * Math.sin(to.decDeg * r) - Math.sin(from.decDeg * r) * Math.cos(to.decDeg * r) * Math.cos(dRa);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

export function skyOf(wcs: Wcs): ShareSky {
  const cx = wcs.width / 2;
  const cy = wcs.height / 2;
  const centre = pixelToSky(wcs, cx, cy);
  // One step up the picture (y counts down from the top in pixelToSky's picture coordinates).
  const up = pixelToSky(wcs, cx, cy - 10);
  const scaleDeg = Math.sqrt(Math.abs(wcs.cd.cd11 * wcs.cd.cd22 - wcs.cd.cd12 * wcs.cd.cd21));
  return {
    raDeg: centre.raDeg,
    decDeg: centre.decDeg,
    widthDeg: scaleDeg * wcs.width,
    heightDeg: scaleDeg * wcs.height,
    scaleArcsec: scaleDeg * 3600,
    upDeg: positionAngle(centre, up),
  };
}

function storedWcs(relPath: string): Wcs | null {
  const row = wcsStmt.get(relPath);
  if (!row) return null;
  try { return parseWcs(JSON.parse(row.wcsJson)); } catch { return null; }
}

function gearOf(objectId: string, nights: string[]): ShareGear[] {
  const sessions = new Map(objectStmts.getSessions.all(objectId).map(s => [s.date, s]));
  const configs = new Map<string, TelescopeOpticalConfig[]>();
  const out = new Map<string, ShareGear>();
  for (const night of nights) {
    const session = sessions.get(night);
    const telescopeId = session?.telescopeId ?? null;
    if (!telescopeId) continue;
    const profile = getProfileById(telescopeId);
    if (!profile) continue;
    if (!configs.has(telescopeId)) configs.set(telescopeId, getOpticalConfigsForProfile(telescopeId));
    const optics = resolveSessionOptics(telescopeId, session ?? null, configs);
    const gear: ShareGear = {
      telescope: profile.name,
      model: profile.model || null,
      optics: optics.configName,
      focalLengthMm: optics.focalLengthMm,
    };
    out.set(JSON.stringify(gear), gear);
  }
  return [...out.values()];
}

function acquisitionOf(objectId: string, nights: string[]): SharePageData['acquisition'] {
  const wanted = new Set(nights);
  const rows: ShareAcquisitionRow[] = [];
  for (const f of getIntegrationBreakdown(objectId).filters) {
    const used = f.nights.filter(n => wanted.has(n.date));
    const frames = used.reduce((s, n) => s + n.frames, 0);
    if (frames === 0) continue;
    rows.push({ filter: f.filter, frames, exposureSec: used.reduce((s, n) => s + n.exposureSec, 0) });
  }
  return {
    rows,
    frames: rows.reduce((s, r) => s + r.frames, 0),
    exposureSec: rows.reduce((s, r) => s + r.exposureSec, 0),
  };
}

/** The page for a share, or null when its image is gone. */
export function buildShareData(share: Share, image?: { width: number | null; height: number | null }): SharePageData | null {
  const record = getProcessedImageRecord(share.processedImageId);
  if (!record || record.objectId !== share.objectId) return null;
  const object = objectStmts.getObject.get(record.objectId);
  const show = (b: ShareBlock) => share.blocks.includes(b);
  const nights = imageNights(record);
  const sessions = new Map(objectStmts.getSessions.all(record.objectId).map(s => [s.date, s]));
  const nightRows: ShareNight[] = nights.map(date => {
    const s = sessions.get(date);
    return {
      date,
      temperatureC: s?.temperature ?? null,
      cloudCoverPct: s?.cloudCover ?? null,
      humidityPct: s?.humidity ?? null,
      moonPct: moonPct(date),
    };
  });
  const run = record.runId ? getProcessingRun(record.runId) : null;
  const wcs = show('sky') ? storedWcs(record.path) : null;
  const name = object?.objectName || object?.catalogId || record.objectId;
  return {
    title: record.title || name,
    object: {
      name,
      catalogId: object?.catalogId ?? null,
      type: object?.objectType ?? null,
      constellation: object?.constellation ?? null,
    },
    nights: nightRows,
    acquisition: show('acquisition') ? acquisitionOf(record.objectId, nights) : null,
    gear: show('gear') ? gearOf(record.objectId, nights) : null,
    sky: wcs ? skyOf(wcs) : null,
    conditions: show('conditions') ? nightRows : null,
    processing: show('processing')
      ? { software: run?.software || null, notes: (record.notes || run?.notes || '').trim() || null }
      : null,
    note: share.note,
    imageWidth: image?.width ?? null,
    imageHeight: image?.height ?? null,
  };
}
