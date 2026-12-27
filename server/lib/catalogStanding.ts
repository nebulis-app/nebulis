/**
 * What the catalog says about how good a target an object is, for Plan My Night (rule 8 in the planner ranking handbook).
 * The server's planner reads it here; the phone apps' standalone planner reads the same answer from the baked planner list.
 */

import { normalizeCatalogNumber, recordFor } from './dsoCatalogData.js';

/** The numbers are baked into the apps' planner list (position 13), so never renumber them. */
export const CATALOG_STANDING = {
  /** A Messier or Caldwell number, or a name that is not just a catalog number (the Horsehead). A good target even where the
   *  catalog lacks a figure or files it inside another galaxy (the Tarantula). */
  wellKnown: 0,
  /** Only a catalog number, or not in the catalog at all. */
  numbered: 1,
  /** Only a catalog number, and a knot, cluster or star cloud inside another galaxy. */
  galaxyPart: 2,
} as const;

export type CatalogStanding = (typeof CATALOG_STANDING)[keyof typeof CATALOG_STANDING];

export function standingOf(id: string): CatalogStanding {
  const record = recordFor(id);
  if (!record) return CATALOG_STANDING.numbered;
  if (record.designations.some(d => /^[MC]\d+$/.test(d)) || normalizeCatalogNumber(record.name) === null) return CATALOG_STANDING.wellKnown;
  return record.partOf == null ? CATALOG_STANDING.numbered : CATALOG_STANDING.galaxyPart;
}
