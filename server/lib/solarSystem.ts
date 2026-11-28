/**
 * Where the Moon, the Sun and the planets are, for the Control page.
 *
 * The deep-sky catalog holds fixed positions. These bodies move, so a position is worked out for an instant and an observing site, here,
 * and never stored. The telescope's planet view wants coordinates of the date (what its own channel speaks, the same convention as
 * `toScopeCoordinates`), measured from the observer's spot on Earth. The Go to boxes on the page are J2000, so both are returned.
 *
 * Pluto is left out on purpose: at magnitude 14 the Seestar cannot show it.
 */
import * as Astronomy from 'astronomy-engine';

export const PLANET_IDS = ['mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'] as const;
export const SOLAR_BODY_IDS = ['moon', 'sun', ...PLANET_IDS] as const;

export type PlanetId = (typeof PLANET_IDS)[number];
export type SolarBodyId = (typeof SOLAR_BODY_IDS)[number];
export type SolarBodyKind = 'moon' | 'sun' | 'planet';

export const isSolarBodyId = (value: unknown): value is SolarBodyId => typeof value === 'string' && (SOLAR_BODY_IDS as readonly string[]).includes(value);
export const isPlanetId = (value: unknown): value is PlanetId => typeof value === 'string' && (PLANET_IDS as readonly string[]).includes(value);

const NAMES: Record<SolarBodyId, string> = {
  moon: 'Moon', sun: 'Sun', mercury: 'Mercury', venus: 'Venus', mars: 'Mars', jupiter: 'Jupiter', saturn: 'Saturn', uranus: 'Uranus', neptune: 'Neptune',
};

const BODIES: Record<SolarBodyId, Astronomy.Body> = {
  moon: Astronomy.Body.Moon, sun: Astronomy.Body.Sun, mercury: Astronomy.Body.Mercury, venus: Astronomy.Body.Venus, mars: Astronomy.Body.Mars,
  jupiter: Astronomy.Body.Jupiter, saturn: Astronomy.Body.Saturn, uranus: Astronomy.Body.Uranus, neptune: Astronomy.Body.Neptune,
};

/**
 * Bodies kept out of the Control page, its search and its start request. The Moon and the Sun were hidden on 2026-11-21 (a start was
 * followed by the telescope restarting) and shown again the same day; the web page shows them, the iPhone/iPad Control screen still
 * hides them. Add an id here to hide it everywhere the server decides.
 */
export const HIDDEN_SOLAR_BODY_IDS: readonly SolarBodyId[] = [];
export const isHiddenSolarBody = (id: unknown): boolean => HIDDEN_SOLAR_BODY_IDS.some(hidden => hidden === id);

export const solarBodyName = (id: SolarBodyId): string => NAMES[id];
export const solarBodyKind = (id: SolarBodyId): SolarBodyKind => (id === 'moon' || id === 'sun' ? id : 'planet');

/** Other names a person may type for a body. */
const ALIASES: Partial<Record<SolarBodyId, readonly string[]>> = { moon: ['luna', 'lunar'], sun: ['sol', 'solar'] };

export interface SolarSite { latitude: number; longitude: number }

export interface SolarBodyPosition {
  id: SolarBodyId;
  name: string;
  kind: SolarBodyKind;
  /** J2000 right ascension in hours and declination in degrees, for the Go to boxes. */
  raJ2000: number;
  decJ2000: number;
  /** The same position in coordinates of the date, which is what the telescope's planet view takes. */
  raDate: number;
  decDate: number;
  /** Null when no site position is known. */
  altitudeDeg: number | null;
  azimuthDeg: number | null;
  /** Apparent magnitude, or null when it cannot be worked out. */
  magnitude: number | null;
}

function equatorial(body: Astronomy.Body, time: Astronomy.AstroTime, observer: Astronomy.Observer | null, ofDate: boolean): { ra: number; dec: number } {
  if (observer) {
    const equ = Astronomy.Equator(body, time, observer, ofDate, true);
    return { ra: equ.ra, dec: equ.dec };
  }
  // No site: the position as seen from the middle of the Earth. The Moon can be a degree off that way, which is why the page prefers a site.
  const geo = Astronomy.GeoVector(body, time, true);
  const equ = Astronomy.EquatorFromVector(ofDate ? Astronomy.RotateVector(Astronomy.Rotation_EQJ_EQD(time), geo) : geo);
  return { ra: equ.ra, dec: equ.dec };
}

export function solarBodyPosition(id: SolarBodyId, at: Date, site: SolarSite | null): SolarBodyPosition {
  const body = BODIES[id];
  const time = new Astronomy.AstroTime(at);
  const observer = site ? new Astronomy.Observer(site.latitude, site.longitude, 0) : null;
  const j2000 = equatorial(body, time, observer, false);
  const date = equatorial(body, time, observer, true);
  const horizon = observer ? Astronomy.Horizon(time, observer, date.ra, date.dec, 'normal') : null;
  let magnitude: number | null = null;
  try {
    const mag = Astronomy.Illumination(body, time).mag;
    magnitude = Number.isFinite(mag) ? Math.round(mag * 10) / 10 : null;
  } catch {
    magnitude = null;
  }
  return {
    id, name: NAMES[id], kind: solarBodyKind(id),
    raJ2000: j2000.ra, decJ2000: j2000.dec, raDate: date.ra, decDate: date.dec,
    altitudeDeg: horizon ? horizon.altitude : null, azimuthDeg: horizon ? horizon.azimuth : null,
    magnitude,
  };
}

/** "go to uranus", "image the moon" and "Jupiter" all mean the same search. */
const LEADING_WORDS = /^(?:(?:go\s*to|slew\s*to|point\s*(?:at|to)|image|show(?:\s*me)?|find)\s+)?(?:the\s+)?/;

/**
 * The bodies a typed query names. A prefix of two letters or more is enough ("jup"), and a few other names work ("luna", "sol").
 * Anything that is not one of these is a deep-sky search, so most queries return nothing here.
 */
export function findSolarBodies(query: string): SolarBodyId[] {
  const text = query.trim().toLowerCase().replace(LEADING_WORDS, '').trim();
  if (text.length < 2) return [];
  return SOLAR_BODY_IDS.filter(id => !isHiddenSolarBody(id)).filter(id => id.startsWith(text) || (ALIASES[id] ?? []).some(alias => alias.startsWith(text)));
}
