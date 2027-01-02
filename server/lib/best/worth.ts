/** How rewarding an object is to shoot at all, and which objects are never offered. */
import { CATALOG_STANDING, standingOf } from '../catalogStanding.js';
import { designationsFor, type DsoEntry } from '../dsoCatalog.js';
import { isBoosted } from '../explore/showpiece.js';
import { WORTH } from './constants.js';
import type { BestSettings } from './types.js';

export type WorthTier = keyof typeof WORTH.famous;

/** One word and a number (LBN805, Sh2-232, Arp 100): a catalog's label, not a name people know the object by. */
const CATALOG_NUMBER = /^[a-z]+\d?[\s-]*[a-z]?\d[\d.+-]*[a-z]?$/i;

export function worthTier(entry: DsoEntry): WorthTier {
  if (isBoosted(entry)) return 'picked';
  if (entry.messier != null || designationsFor(entry).some(d => /^C\d+$/i.test(d.trim()))) return 'listed';
  if ([entry.name, ...entry.commonNames].some(n => n.trim() !== '' && !CATALOG_NUMBER.test(n.trim()))) return 'named';
  return 'other';
}

export function worthPart(tier: WorthTier, objects: BestSettings['objects']): number {
  return WORTH[objects][tier];
}

/** From this size (arcminutes) a part of another galaxy is a target of its own, such as NGC 346. */
const GALAXY_PART_MIN_ARCMIN = 5;

/** A quasar is a dot, two stars are not a picture (M 40), and a small part of another galaxy is a speck. */
export function isNeverOffered(entry: Pick<DsoEntry, 'id' | 'type' | 'majorAxisArcmin'>): boolean {
  if (entry.type === 'Quasar' || entry.type === 'Double Star') return true;
  return (entry.majorAxisArcmin ?? 0) < GALAXY_PART_MIN_ARCMIN && standingOf(entry.id) === CATALOG_STANDING.galaxyPart;
}
