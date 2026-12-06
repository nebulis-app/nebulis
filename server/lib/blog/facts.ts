/**
 * What a blog post knows from the library: the object, the nights, the integration by filter, the rig, the Moon and the
 * weather. Read when needed, never stored with the post, so a post follows the library (a night re-graded, a rig
 * renamed). Each fact can be hidden on a post (`hiddenFacts`), and the automatic tags come from here too.
 *
 * Like the shared pages (share/shareData.ts), nothing here carries a site's position, a file name or path, or a device's
 * address: a fact that is not in `PostFacts` cannot reach the blog.
 */
import SunCalc from 'suncalc';
import db from '../db.js';
import { getProcessedImageRecord } from '../library/processed.js';
import { stmts as objectStmts } from '../library/objects.js';
import { getIntegrationBreakdown } from '../library/integration.js';
import { getProfileById } from '../telescopes.js';
import { moonPhaseName } from '../astroCalc.js';
import { acquisitionOf, gearOf, imageNights, type ShareAcquisitionRow, type ShareGear } from '../share/shareData.js';

/** The facts a post can show, each one hidden on its own. */
export const BLOG_FACTS = ['object', 'nights', 'integration', 'rig', 'moon', 'weather'] as const;
export type BlogFact = (typeof BLOG_FACTS)[number];

export interface PostObject {
  id: string;
  name: string;
  catalogId: string | null;
  type: string | null;
  constellation: string | null;
}

export interface PostMoon {
  night: string;
  /** Lit fraction of the disc, 0-100. */
  illumination: number;
  phase: string;
}

export interface PostWeather {
  night: string;
  temperature: number | null;
  cloudCover: number | null;
  humidity: number | null;
  windSpeed: number | null;
}

/** One object shot on a night post's night. */
export interface PostShot {
  objectId: string;
  name: string;
  frames: number;
  exposureSec: number;
}

export interface PostFacts {
  object: PostObject | null;
  nights: string[];
  integration: { rows: ShareAcquisitionRow[]; frames: number; exposureSec: number } | null;
  rig: ShareGear[] | null;
  moon: PostMoon[];
  weather: PostWeather[];
  /** A night post: every object shot that night. Empty otherwise. */
  shot: PostShot[];
}

/** What a post needs to find its facts. */
export interface FactSource {
  kind: 'picture' | 'night' | 'note';
  processedImageId: string | null;
  objectId: string | null;
  night: string | null;
}

const EMPTY: PostFacts = { object: null, nights: [], integration: null, rig: null, moon: [], weather: [], shot: [] };

const sessionsOfNight = db.prepare<[string], { objectId: string; telescopeId: string | null }>(
  'SELECT objectId, telescopeId FROM librarySessions WHERE date = ? ORDER BY objectId',
);
const sessionOf = db.prepare<[string, string], { temperature: number | null; cloudCover: number | null; humidity: number | null; windSpeed: number | null }>(
  'SELECT temperature, cloudCover, humidity, windSpeed FROM librarySessions WHERE objectId = ? AND date = ?',
);

function objectOf(objectId: string): PostObject | null {
  const row = objectStmts.getObject.get(objectId);
  if (!row) return null;
  return {
    id: objectId,
    name: row.objectName || row.catalogId || objectId,
    catalogId: row.catalogId ?? null,
    type: row.objectType ?? null,
    constellation: row.constellation ?? null,
  };
}

/** The Moon on the evening of a night (yyyy-MM-dd): its lit fraction does not depend on where the site is. */
export function moonOf(night: string): PostMoon {
  const m = SunCalc.getMoonIllumination(new Date(`${night}T22:00:00Z`));
  return { night, illumination: Math.round(m.fraction * 100), phase: moonPhaseName(m.phase) };
}

function weatherOf(objectId: string, night: string): PostWeather | null {
  const s = sessionOf.get(objectId, night);
  if (!s || [s.temperature, s.cloudCover, s.humidity, s.windSpeed].every(v => v === null)) return null;
  return { night, ...s };
}

function shotOn(night: string): PostShot[] {
  const ids = [...new Set(sessionsOfNight.all(night).map(r => r.objectId))];
  const out: PostShot[] = [];
  for (const id of ids) {
    const object = objectOf(id);
    if (!object) continue;
    let frames = 0;
    let exposureSec = 0;
    for (const f of getIntegrationBreakdown(id).filters) {
      for (const n of f.nights) if (n.date === night) { frames += n.frames; exposureSec += n.exposureSec; }
    }
    out.push({ objectId: id, name: object.name, frames, exposureSec });
  }
  return out;
}

/** Everything the library knows for a post, before any is hidden. */
export function factsFor(source: FactSource): PostFacts {
  if (source.kind === 'picture' || (source.kind === 'note' && source.processedImageId)) {
    const record = source.processedImageId ? getProcessedImageRecord(source.processedImageId) : null;
    if (!record) return EMPTY;
    // A note's picture brings only its object: the rest belongs to picture posts.
    if (source.kind === 'note') return { ...EMPTY, object: objectOf(record.objectId) };
    const nights = imageNights(record);
    const rigs = gearOf(record.objectId, nights);
    return {
      object: objectOf(record.objectId),
      nights,
      integration: acquisitionOf(record.objectId, nights, rigs.filters),
      rig: rigs.gear.length > 0 ? rigs.gear : null,
      moon: nights.map(moonOf),
      weather: nights.map(n => weatherOf(record.objectId, n)).filter((w): w is PostWeather => w !== null),
      shot: [],
    };
  }
  if (source.kind === 'night' && source.night) {
    const night = source.night;
    const shot = shotOn(night);
    const objectId = source.objectId ?? (shot.length === 1 ? shot[0]!.objectId : null);
    const rigs = objectId ? gearOf(objectId, [night]) : null;
    const weather = (objectId ? [objectId] : shot.map(s => s.objectId))
      .map(id => weatherOf(id, night))
      .find((w): w is PostWeather => w !== null);
    return {
      object: objectId ? objectOf(objectId) : null,
      nights: [night],
      integration: objectId ? acquisitionOf(objectId, [night], rigs?.filters ?? new Map()) : null,
      rig: rigs && rigs.gear.length > 0 ? rigs.gear : null,
      moon: [moonOf(night)],
      weather: weather ? [weather] : [],
      shot,
    };
  }
  return EMPTY;
}

/** The facts with the hidden ones taken out. */
export function visibleFacts(facts: PostFacts, hidden: readonly BlogFact[]): PostFacts {
  const off = new Set(hidden);
  return {
    object: off.has('object') ? null : facts.object,
    nights: off.has('nights') ? [] : facts.nights,
    integration: off.has('integration') ? null : facts.integration,
    rig: off.has('rig') ? null : facts.rig,
    moon: off.has('moon') ? [] : facts.moon,
    weather: off.has('weather') ? [] : facts.weather,
    shot: off.has('object') ? [] : facts.shot,
  };
}

/** The automatic tags: the object, its type and constellation, the rig's telescope; a night post adds what was shot. */
export function autoTags(facts: PostFacts, source: FactSource): string[] {
  const tags: string[] = [];
  if (facts.object) {
    tags.push(facts.object.name);
    if (facts.object.type) tags.push(facts.object.type);
    if (facts.object.constellation) tags.push(facts.object.constellation);
  }
  for (const s of facts.shot) tags.push(s.name);
  for (const g of facts.rig ?? []) tags.push(g.telescope);
  if (source.kind === 'night' && source.night && !facts.rig) {
    for (const r of sessionsOfNight.all(source.night)) {
      const profile = r.telescopeId ? getProfileById(r.telescopeId) : null;
      if (profile) tags.push(profile.name);
    }
  }
  return uniqueTags(tags);
}

/** Trimmed, one space, at most 40 characters, each once whatever its case, in the order first seen. */
export function uniqueTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.replace(/\s+/g, ' ').trim().slice(0, 40);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}
