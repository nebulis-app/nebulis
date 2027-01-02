/**
 * The whitelisted page data for one shared picture. Everything the public
 * page may say is chosen here: the object from the catalog, the night's
 * figures, the gear attached to the telescope that shot it, and a fixed
 * description. A filename, path, site, coordinate, serial or FITS header is
 * never read.
 */
import db from '../db.js';
import { getCatalogEntry } from '../catalogLookup.js';
import { listGear } from '../gear.js';
import { getIntegrationBreakdownAsync } from '../library/integration.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { localDateKey } from '../timezone.js';
import type { ShareAbout, ShareImageManifest, ShareRig } from './manifest.js';
import type { SharePicture } from './pictures.js';

function rigFor(record: SharePicture): ShareRig | null {
  if (!record.date) return null;
  const session = db.prepare<[string, string], { telescopeId: string | null }>(
    'SELECT telescopeId FROM librarySessions WHERE objectId = ? AND date = ?',
  ).get(record.objectId, record.date);
  if (!session?.telescopeId) return null;

  const profile = db.prepare<[string], { name: string }>(
    'SELECT name FROM telescopeProfiles WHERE id = ?',
  ).get(session.telescopeId);
  if (!profile) return null;

  const gear = listGear().filter(item => item.telescopeId === session.telescopeId);
  const ofKind = (kind: string) => gear.filter(item => item.kind === kind).map(item => item.name).filter(Boolean);
  return {
    telescope: profile.name.slice(0, 80),
    camera: ofKind('camera')[0]?.slice(0, 80) ?? null,
    filters: ofKind('filter').map(name => name.slice(0, 64)).slice(0, 16),
    mount: ofKind('mount')[0]?.slice(0, 40) ?? null,
  };
}

function aboutFor(objectId: string): ShareAbout | null {
  const object = getCatalogEntry(objectId);
  if (!object) return null;
  return {
    constellation: object.constellation?.slice(0, 40) || null,
    ra: object.ra?.slice(0, 20) ?? null,
    dec: object.dec?.slice(0, 20) ?? null,
    distanceLy: typeof object.distanceLy === 'number' ? object.distanceLy : null,
    description: object.description?.slice(0, 2000) || null,
  };
}

async function nightFigures(record: SharePicture): Promise<{ frames: number; seconds: number; filters: string[] }> {
  const breakdown = await getIntegrationBreakdownAsync(record.objectId);
  const filters = new Set<string>();
  let frames = 0;
  let seconds = 0;

  if (record.date) {
    for (const filter of breakdown.filters) {
      const night = filter.nights.find(n => n.date === record.date);
      if (!night) continue;
      frames += night.frames;
      seconds += night.exposureSec;
      if (filter.filter) filters.add(filter.filter);
    }
  }

  if (frames === 0) {
    frames = breakdown.totalFrames;
    seconds = breakdown.totalExposureSec;
    for (const filter of breakdown.filters) if (filter.filter) filters.add(filter.filter);
  }

  return { frames, seconds, filters: [...filters].sort() };
}

/**
 * Integration across an album, counting each night once. A picture with no
 * night stands for every night of its object.
 */
export function albumTotalSeconds<T extends Pick<SharePicture, 'objectId' | 'date'>>(pictures: T[], secondsOf: (picture: T) => number): number {
  let total = 0;
  for (const objectId of new Set(pictures.map(p => p.objectId))) {
    const own = pictures.filter(p => p.objectId === objectId);
    const everyNight = own.find(p => !p.date);
    if (everyNight) {
      total += secondsOf(everyNight);
      continue;
    }
    for (const date of new Set(own.map(p => p.date))) total += secondsOf(own.find(p => p.date === date)!);
  }
  return total;
}

/** The whitelisted manifest entry for one picture. */
export async function shareImageManifest(record: SharePicture): Promise<ShareImageManifest> {
  const object = getCatalogEntry(record.objectId);
  const figures = await nightFigures(record);
  const uploaded = new Date(record.uploadedAt);
  const capturedOn = record.date
    ?? localDateKey(Number.isNaN(uploaded.getTime()) ? new Date() : uploaded, activeSiteTimeZone());

  const objectName = (object?.name || record.objectId).slice(0, 120);
  return {
    title: record.title.trim().slice(0, 120) || objectName,
    objectName,
    designation: (object?.id ?? record.objectId).slice(0, 40),
    objectType: (object?.type ?? '').slice(0, 40),
    capturedOn,
    integrationSeconds: Math.max(0, Math.round(figures.seconds)),
    frameCount: Math.max(0, Math.round(figures.frames)),
    filter: figures.filters.length > 0 ? figures.filters.join(', ').slice(0, 64) : null,
    rig: rigFor(record),
    about: aboutFor(record.objectId),
  };
}
