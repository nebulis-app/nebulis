/**
 * What each DWARF model accepts in an on-device shooting schedule.
 *
 * Sources: the DWARFLAB app's astro settings (Nov 2026) and the index tables of
 * stevejcl/dwarf_python_api (branch multi_V3, lib/data_utils.py). The exposure
 * index is NOT derived from the seconds: it is a position in the device's own
 * table, and an index the device does not know makes it accept the schedule and
 * shoot the whole night at 1/30 s. So only listed exposures are ever sent.
 */
import type { TelescopeKind } from '../types/telescopeKind.js';

export interface DwarfExposure {
  /** Seconds, as shown to the user. */
  sec: number;
  /** The device's index for it (ShootingTask `shutterIndex`). */
  index: number;
  /** The device's name for it (ShootingTask `shutterName`). */
  name: string;
}

export interface DwarfFilter {
  /** ShootingTask `filterModeIndex`. */
  index: number;
  /** ShootingTask `filterModeName`, as the device's own tables spell it. */
  name: string;
  /** Short label for the UI. */
  label: 'VIS' | 'Astro' | 'HO';
}

export interface DwarfModel {
  kind: TelescopeKind;
  label: string;
  exposures: DwarfExposure[];
  gainMin: number;
  gainMax: number;
  gainStep: number;
  /** Built-in filters: the only ones a schedule can name, since the device
   *  cannot swap an external filter between blocks. Empty for a model with
   *  none (DWARF II). */
  filters: DwarfFilter[];
  /** ShootingScheduleMsg `device_id` values to try, in order. The device answers
   *  -16300 "device id does not match" to a wrong one, and the next candidate is
   *  tried on that answer. DWARF 3: field-confirmed 2 (firmware V1.5.5.1, Nov
   *  2026; 3 was refused). It is the device's /deviceInfo deviceId
   *  (1 DWARF II, 2 DWARF 3, 4 DWARF mini). */
  scheduleDeviceIds: number[];
  /** True once a schedule was sent to a real one and stored as sent. The
   *  others follow the same spec but are untested, and the dialog says so. */
  fieldTested: boolean;
}

const D3_EXPOSURES: Array<[number, number]> = [
  [1, 120], [1.3, 123], [1.6, 126], [2, 129], [2.5, 132], [3.2, 135], [4, 138], [5, 141],
  [6, 144], [8, 147], [10, 150], [13, 153], [15, 156], [30, 159], [45, 160], [60, 162],
  [90, 163], [120, 165],
];

const toExposures = (rows: Array<[number, number]>): DwarfExposure[] =>
  rows.map(([sec, index]) => ({ sec, index, name: String(sec) }));

const VIS: DwarfFilter = { index: 0, name: 'VIS Filter', label: 'VIS' };
const ASTRO: DwarfFilter = { index: 1, name: 'Astro Filter', label: 'Astro' };
const HO: DwarfFilter = { index: 2, name: 'Duo-Band Filter', label: 'HO' };

export const DWARF_MODELS: Partial<Record<TelescopeKind, DwarfModel>> = {
  'dwarf-3': {
    kind: 'dwarf-3',
    label: 'DWARF 3',
    exposures: toExposures(D3_EXPOSURES),
    gainMin: 40, gainMax: 240, gainStep: 10,
    filters: [VIS, ASTRO, HO],
    scheduleDeviceIds: [2, 3],
    fieldTested: true,
  },
  'dwarf-2': {
    kind: 'dwarf-2',
    label: 'DWARF II',
    // Astro exposures stop at 15 s; same indices as the DWARF 3 up to there.
    exposures: toExposures(D3_EXPOSURES.filter(([sec]) => sec <= 15)),
    gainMin: 40, gainMax: 240, gainStep: 10,
    // No built-in filter.
    filters: [],
    // /deviceInfo deviceId of a DWARF II (dwarf_python_api DEVICE_INFO_HTTP_MODEL_MAP).
    scheduleDeviceIds: [1],
    fieldTested: false,
  },
  'dwarf-mini': {
    kind: 'dwarf-mini',
    label: 'DWARF mini',
    exposures: toExposures([...D3_EXPOSURES, [180, 168]]),
    gainMin: 40, gainMax: 240, gainStep: 10,
    filters: [ASTRO, HO],
    scheduleDeviceIds: [4, 5],
    fieldTested: false,
  },
};

export function dwarfModelFor(kind: TelescopeKind | string): DwarfModel | null {
  return (DWARF_MODELS as Record<string, DwarfModel | undefined>)[kind] ?? null;
}

/** The listed exposure for `sec`, or null. Compared with a small tolerance so
 *  1.3 typed as 1.30 still matches; never rounded to a neighbour. */
export function exposureFor(model: DwarfModel, sec: number): DwarfExposure | null {
  return model.exposures.find(e => Math.abs(e.sec - sec) < 1e-6) ?? null;
}

/** Every gain the model accepts, lowest first. */
export function gainsOf(model: DwarfModel): number[] {
  const out: number[] = [];
  for (let g = model.gainMin; g <= model.gainMax; g += model.gainStep) out.push(g);
  return out;
}

export function gainIsValid(model: DwarfModel, gain: number): boolean {
  return Number.isInteger(gain)
    && gain >= model.gainMin && gain <= model.gainMax
    && (gain - model.gainMin) % model.gainStep === 0;
}

/**
 * The device filter for a block's free-text `filter`, falling back to its
 * filter band when no filter was named. Returns `guessed: true` when the band
 * (or nothing) decided, so the UI can say so. Only the model's built-in
 * filters are accepted: an external filter cannot be changed by the device
 * between blocks, so a schedule naming one could not be shot as planned.
 * A model with no built-in filter (DWARF II) has no filter to choose: the
 * block's filter is ignored and `filter` is null.
 */
export function filterFor(
  model: DwarfModel,
  filter: string | null,
  band: 'broadband' | 'narrowband' | null,
): { filter: DwarfFilter | null; guessed: boolean } | { error: 'unknown-filter'; given: string } {
  if (model.filters.length === 0) return { filter: null, guessed: false };
  const key = (filter ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (key) {
    const aliases: Record<string, 'VIS' | 'Astro' | 'HO'> = {
      vis: 'VIS', visfilter: 'VIS', uvir: 'VIS', uvircut: 'VIS', ircut: 'VIS',
      astro: 'Astro', astrofilter: 'Astro', irpass: 'Astro',
      ho: 'HO', duoband: 'HO', duobandfilter: 'HO', dualband: 'HO', hao3: 'HO', hoiii: 'HO',
    };
    const label = aliases[key];
    const match = label ? model.filters.find(f => f.label === label) : undefined;
    return match ? { filter: match, guessed: false } : { error: 'unknown-filter', given: filter!.trim() };
  }
  const label = band === 'narrowband' ? 'HO' : 'Astro';
  const match = model.filters.find(f => f.label === label) ?? model.filters[0];
  return { filter: match, guessed: true };
}
