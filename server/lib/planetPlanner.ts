/**
 * The planets in the planner.
 *
 * Like a comet (cometPlanner.ts), a planet moves, so the planner cannot hold it as a fixed catalog position. Unlike a comet,
 * nothing has to be asked of a third party: astronomy-engine (solarSystem.ts) gives its position from the site for any
 * instant. So each planet gets the same hourly rows a comet gets from JPL Horizons, over the same EPHEMERIS_DAYS nights, and
 * goes through the same night-by-night summary (bodyNights) and the same "tonight's target" shape, so the client places
 * a planet's block exactly as it places a comet's: at the planet's position at the block's middle.
 *
 * The Moon and the Sun are left out: neither is a planner target. Pluto is left out as solarSystem.ts leaves it out.
 */
import db from './db.js';
import { EPHEMERIS_DAYS, type EphemerisRow } from './horizons.js';
import { aboveFloor, bodyNights, type BodyNight } from './cometPlanner.js';
import { PLANET_IDS, solarBodyName, solarBodyPosition, type PlanetId } from './solarSystem.js';
import * as Astronomy from 'astronomy-engine';

const HOUR_MS = 3_600_000;
const AU_KM = 149_597_870.7;
const RAD_TO_ARCSEC = 206_264.806;

/** Equatorial diameters, km (Saturn without its rings). */
const DIAMETER_KM: Record<PlanetId, number> = {
  mercury: 4_879, venus: 12_104, mars: 6_792, jupiter: 142_984, saturn: 120_536, uranus: 51_118, neptune: 49_528,
};

const BODIES: Record<PlanetId, Astronomy.Body> = {
  mercury: Astronomy.Body.Mercury, venus: Astronomy.Body.Venus, mars: Astronomy.Body.Mars, jupiter: Astronomy.Body.Jupiter,
  saturn: Astronomy.Body.Saturn, uranus: Astronomy.Body.Uranus, neptune: Astronomy.Body.Neptune,
};

export interface Planet {
  /** The planner target id and block objectId: the solar system catalog's name ("Jupiter"). */
  designation: string;
  id: PlanetId;
  label: string;
  kind: 'planet';
  /** The library object for a planet already imaged, else null. */
  libraryObjectId: string | null;
}

const libraryStmt = db.prepare<[string, string], { objectId: string }>(
  'SELECT objectId FROM libraryObjects WHERE deleted = 0 AND (lower(objectId) = ? OR lower(objectName) = ?) LIMIT 1',
);

/** The seven planets, Mercury outward, each with its library object when there is one. */
export function listPlanets(): Planet[] {
  return PLANET_IDS.map(id => {
    const label = solarBodyName(id);
    const lower = label.toLowerCase();
    return { designation: label, id, label, kind: 'planet' as const, libraryObjectId: libraryStmt.get(lower, lower)?.objectId ?? null };
  });
}

/** Apparent equatorial diameter, arcseconds, at an instant. */
export function planetDiameterArcsec(id: PlanetId, at: Date): number {
  const distanceAu = Astronomy.GeoVector(BODIES[id], new Astronomy.AstroTime(at), true).Length();
  return Math.round((DIAMETER_KM[id] / (distanceAu * AU_KM)) * RAD_TO_ARCSEC * 10) / 10;
}

/**
 * Hourly rows from the site, the same shape as Horizons' (J2000 position, azimuth and elevation with refraction,
 * magnitude), from an hour before `from` to `days` days after it.
 */
export function planetEphemeris(id: PlanetId, site: { latitude: number; longitude: number }, from: Date, days: number): EphemerisRow[] {
  const rows: EphemerisRow[] = [];
  const start = Math.floor(from.getTime() / HOUR_MS) * HOUR_MS - HOUR_MS;
  const end = from.getTime() + days * 24 * HOUR_MS;
  for (let t = start; t <= end; t += HOUR_MS) {
    const at = new Date(t);
    const p = solarBodyPosition(id, at, site);
    rows.push({
      t: at.toISOString(),
      ra: p.raJ2000,
      dec: p.decJ2000,
      az: Math.round((p.azimuthDeg ?? 0) * 10) / 10,
      alt: Math.round((p.altitudeDeg ?? -90) * 10) / 10,
      mag: p.magnitude,
    });
  }
  return rows;
}

export interface PlanetEntry {
  body: Planet;
  status: 'ok';
  message: null;
  /** Tonight's planner target when it clears the floor, placed at its best time; else null. */
  target: PlanetTarget | null;
  nights: BodyNight[];
  /** Tonight's hourly rows (timeline window, an hour either side), for blocks placed at other times. */
  tonight: EphemerisRow[];
  /** Apparent diameter at tonight's best time (or the middle of the night), arcseconds. */
  diameterArcsec: number;
}

export interface PlanetTarget {
  id: string; ngcName: string; name: string; type: 'Planet'; typeCode: 'Planet'; constellation: null;
  magnitude: number | null; majorAxisArcmin: number; ra: number; dec: number; commonNames: string[]; aliases: string[];
  altNow: number; azNow: number; maxAlt: number; maxAltTime: string | null; risesAt: string | null; setsAt: string | null;
  isInWishlist: boolean; isAlreadyImaged: boolean; libraryObjectId: string | null;
}

/**
 * Every planet for a site and night: its nights over the next EPHEMERIS_DAYS - 1, and tonight's target when it clears
 * the floor. `windows` are the imaging windows, tonight first, as /planner/comets builds them.
 */
export function planetsForNight(opts: {
  site: { latitude: number; longitude: number };
  anchor: Date;
  windows: { start: Date; end: Date }[];
  tonightTimeline: { start: Date; end: Date } | null;
  minAlt: number;
  wishlistIds: ReadonlySet<string>;
  now?: Date;
}): PlanetEntry[] {
  const { site, anchor, windows, tonightTimeline, minAlt, wishlistIds } = opts;
  const now = opts.now ?? new Date();
  return listPlanets().map(body => {
    const rows = planetEphemeris(body.id, site, anchor, EPHEMERIS_DAYS);
    // A planet is far brighter than the Moon's glow: the Moon verdict is a comet's question, not a planet's.
    const nights = bodyNights(rows, windows, site, minAlt).map(n => ({ ...n, moonVerdict: null }));
    const tonight = tonightTimeline
      ? rows.filter(r => { const t = new Date(r.t).getTime(); return t >= tonightTimeline.start.getTime() - HOUR_MS && t <= tonightTimeline.end.getTime() + HOUR_MS; })
      : [];
    const tonightNight = nights[0];
    const sizeAt = tonightNight?.bestTime ? new Date(tonightNight.bestTime)
      : windows[0] ? new Date((windows[0].start.getTime() + windows[0].end.getTime()) / 2) : anchor;
    const diameterArcsec = planetDiameterArcsec(body.id, sizeAt);
    let target: PlanetTarget | null = null;
    if (tonightNight?.observable && tonightNight.ra !== null && tonightNight.dec !== null && windows[0]) {
      const { risesAt, setsAt } = aboveFloor(rows, windows[0], minAlt);
      const current = solarBodyPosition(body.id, now, site);
      target = {
        id: body.designation,
        ngcName: body.designation,
        name: body.label,
        type: 'Planet',
        typeCode: 'Planet',
        constellation: null,
        magnitude: tonightNight.magnitude,
        majorAxisArcmin: Math.round((diameterArcsec / 60) * 100) / 100,
        ra: tonightNight.ra,
        dec: tonightNight.dec,
        commonNames: [],
        aliases: [],
        altNow: Math.round((current.altitudeDeg ?? 0) * 10) / 10,
        azNow: Math.round((current.azimuthDeg ?? 0) * 10) / 10,
        maxAlt: tonightNight.maxAlt ?? 0,
        maxAltTime: tonightNight.bestTime,
        risesAt,
        setsAt,
        isInWishlist: wishlistIds.has(body.designation),
        isAlreadyImaged: body.libraryObjectId !== null,
        libraryObjectId: body.libraryObjectId,
      };
    }
    return { body, status: 'ok' as const, message: null, target, nights, tonight, diameterArcsec };
  });
}
