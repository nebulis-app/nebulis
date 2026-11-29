/**
 * Library import: when to walk a device's side folders.
 *
 * Besides the objects, a sync reads a few device-wide folders: a Dwarf's RESTACKED, CALI_FRAME,
 * DWARF_DARK and every other folder at its root, a SeeStar's dark library, an ASIAIR's calibration
 * folders. Walking them means listing every directory and comparing every file, and over a Dwarf's FTP
 * (one serialized connection) that is most of the run. Those folders change when a person shoots
 * calibration frames or restacks, not between two hourly ticks, so a scheduled run walks them only when
 * it copied something new or when they were last walked long enough ago.
 *
 * A manual sync always walks them: the person asked for a full sync.
 */

/** How long a scheduled run trusts a previous walk of the side folders. */
export const DEVICE_SWEEP_INTERVAL_MS = 12 * 60 * 60 * 1000;

const lastSweptAt = new Map<string, number>();

export function shouldSweepDevice(opts: { profileId: string; manual: boolean; foundNewFiles: boolean; now?: number }): boolean {
  if (opts.manual || opts.foundNewFiles) return true;
  const last = lastSweptAt.get(opts.profileId);
  return last === undefined || (opts.now ?? Date.now()) - last >= DEVICE_SWEEP_INTERVAL_MS;
}

export function markDeviceSwept(profileId: string, now: number = Date.now()): void {
  lastSweptAt.set(profileId, now);
}

/** Forget every walk. For tests. */
export function resetDeviceSweeps(): void {
  lastSweptAt.clear();
}
