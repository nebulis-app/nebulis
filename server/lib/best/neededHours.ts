/**
 * How many good hours a clean picture of an object takes, from its brightness, its type and the sky it is shot from.
 * The model and its figures are those of the goal suggestion (src/lib/integrationSuggestion.ts) with no Moon, because
 * good hours already take the Moon off. Two things are added: a nebula's published brightness grade decides before its
 * magnitude does, and a nebula with neither is taken to be very faint. tests/backend/best/neededHours.test.ts holds the
 * two copies equal.
 */
import type { DsoEntry } from '../dsoCatalog.js';
import { BORTLE_SQM, QUALITY_FACTOR, REFERENCE_BORTLE } from './constants.js';
import { bortleClass, clamp } from './goodHours.js';
import { nebulaGrade } from './nebulaGrades.js';
import type { BestSettings } from './types.js';

type Brightness = 'bright' | 'moderate' | 'faint' | 'very-faint';
const ORDER: readonly Brightness[] = ['bright', 'moderate', 'faint', 'very-faint'];
const BASE_HOURS: Readonly<Record<Brightness, number>> = { 'bright': 2, 'moderate': 4, 'faint': 8, 'very-faint': 14 };
const GRADE: readonly Brightness[] = ['bright', 'moderate', 'faint', 'faint', 'very-faint', 'very-faint'];

const TYPE_PROFILES: readonly { all?: true; match: readonly string[]; brightness: Brightness; factor: number }[] = [
  { match: ['cluster', 'nebula'], all: true, brightness: 'moderate', factor: 1 },
  // Stars are clean in half the time: there is no faint structure to dig out.
  { match: ['globular', 'open cluster', 'star cloud', 'star association', 'double star'], brightness: 'bright', factor: 0.5 },
  { match: ['planetary'], brightness: 'bright', factor: 1 },
  { match: ['supernova', 'dark', 'galaxy'], brightness: 'faint', factor: 1 },
];
const OTHER_TYPE = { brightness: 'moderate' as Brightness, factor: 1 };

export interface Needed { hours: number; brightnessKnown: boolean }

/** Mean surface brightness in mag/arcsec2, or null when the catalog lacks the magnitude or the size. */
function surfaceBrightness(entry: DsoEntry): number | null {
  const { magnitude, majorAxisArcmin: major, minorAxisArcmin } = entry;
  if (magnitude == null || !Number.isFinite(magnitude) || major == null || !(major > 0)) return null;
  const minor = minorAxisArcmin != null && minorAxisArcmin > 0 && minorAxisArcmin < major ? minorAxisArcmin : major;
  const arcsec = (axis: number) => Math.max(axis, 0.5) * 60;
  return magnitude + 2.5 * Math.log10((Math.PI / 4) * arcsec(major) * arcsec(minor));
}

const brightnessOf = (sb: number): Brightness => (sb < 21 ? 'bright' : sb < 22.5 ? 'moderate' : sb < 24 ? 'faint' : 'very-faint');

/** What the hours depend on apart from the sky and the wanted quality. `brightness` indexes `BASE_HOURS` in order. */
export function hoursClass(entry: DsoEntry, narrowband: boolean): { brightness: number; factor: number; brightnessKnown: boolean } {
  const type = entry.type.toLowerCase();
  const profile = TYPE_PROFILES.find(p => (p.all ? p.match.every(m => type.includes(m)) : p.match.some(m => type.includes(m)))) ?? OTHER_TYPE;
  const isNebula = type.includes('nebula') || type.includes('supernova');
  const hasMagnitude = entry.magnitude != null && Number.isFinite(entry.magnitude);
  const grade = isNebula ? nebulaGrade(entry.id) : null;

  let brightness: Brightness;
  if (grade !== null) brightness = GRADE[grade - 1]!;
  else if (isNebula && !hasMagnitude) brightness = 'very-faint';
  else {
    const sb = surfaceBrightness(entry);
    const measured = sb === null ? null : brightnessOf(sb);
    // Through a narrowband filter the type is a floor: a visual magnitude over the whole size makes the Bubble look very faint.
    const typeWins = narrowband && measured !== null && ORDER.indexOf(profile.brightness) < ORDER.indexOf(measured);
    brightness = measured === null || typeWins ? profile.brightness : measured;
  }

  return { brightness: ORDER.indexOf(brightness), factor: profile.factor, brightnessKnown: grade !== null || hasMagnitude };
}

export function neededHours(entry: DsoEntry, o: { bortle: number | null; narrowband: boolean; quality: BestSettings['quality'] }): Needed {
  const c = hoursClass(entry, o.narrowband);
  const skyFlux = 10 ** (0.4 * (BORTLE_SQM[REFERENCE_BORTLE]! - BORTLE_SQM[bortleClass(o.bortle)]!));
  const sky = clamp(skyFlux ** (o.narrowband ? 0.25 : 0.5), 0.6, 3);
  const hours = clamp(BASE_HOURS[ORDER[c.brightness]!] * c.factor * sky * QUALITY_FACTOR[o.quality], 1, 40);
  return { hours: Math.round(hours * 2) / 2, brightnessKnown: c.brightnessKnown };
}
