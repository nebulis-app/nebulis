import type { ExploreCategoryId } from '../../lib/api/explore';

export interface ExploreCategoryMeta {
  id: ExploreCategoryId;
}

/**
 * Display order of the browse tiles.
 *
 * No per-tile background color: these tiles paint the page canvas (`bg-slate-950`)
 * until their picture decodes, which is invisible against the page. A saturated
 * tint here used to flash a wall of solid color blocks — two of them bright red
 * (`#be123c`, `#9f1239`) — for the moment between first paint and the images
 * arriving, which read as the page flashing red before it settled.
 */
export const EXPLORE_CATEGORIES: ExploreCategoryMeta[] = [
  { id: 'showpieces' },
  { id: 'galaxies' },
  { id: 'emission-nebulae' },
  { id: 'planetary-nebulae' },
  { id: 'supernova-remnants' },
  { id: 'clusters' },
  { id: 'dark-reflection' },
  { id: 'galaxy-groups' },
];

export function categoryMeta(id: string): ExploreCategoryMeta | undefined {
  return EXPLORE_CATEGORIES.find(c => c.id === id);
}
