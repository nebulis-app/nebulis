/**
 * The filters built into a smart telescope, under the names its own frames carry, so a suggested goal lands on the row
 * the frames fill. Null where the telescope has no such filter. A custom rig (asiair, other) is not here: its owner lists
 * its filters in Settings.
 *
 * The names are the telescopes' own: a SeeStar writes "LP" (its dual-band filter) or "IRCUT" (LP off), a DWARF "HO" or
 * "Astro" (server/lib/dwarfSchedule/models.ts). The DWARF II has no built-in filter.
 */
import type { TelescopeKind } from './telescopePresets';

export interface BuiltInFilters {
  dualBand: string;
  broadband: string;
}

const SEESTAR: BuiltInFilters = { dualBand: 'LP', broadband: 'IRCUT' };
const DWARF: BuiltInFilters = { dualBand: 'HO', broadband: 'Astro' };

const BUILT_IN_FILTERS: Record<TelescopeKind, BuiltInFilters | null> = {
  'seestar-s50': SEESTAR,
  'seestar-s50-pro': SEESTAR,
  'seestar-s30': SEESTAR,
  'seestar-s30-pro': SEESTAR,
  'dwarf-3': DWARF,
  'dwarf-mini': DWARF,
  'dwarf-2': null,
  asiair: null,
  other: null,
};

export function builtInFiltersFor(kind: TelescopeKind): BuiltInFilters | null {
  return BUILT_IN_FILTERS[kind] ?? null;
}
