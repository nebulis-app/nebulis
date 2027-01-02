/** The next night worth setting up for one object: a good night on the Forecast page that also has the object up. */
import SunCalc from 'suncalc';
import type { GoodNight } from './api/explore';
import { isGoodNight, type NightRow } from './nightRows';

/** The clear stretch and the object's own hours must share at least this much, or a clear night is no use for it. */
const MIN_SHARED_MS = 3_600_000;

const time = (iso: string | null | undefined): number | null => (iso ? Date.parse(iso) : null);

function sharedMs(row: NightRow, night: GoodNight): number {
  const clearStart = time(row.rating?.clearStart), clearEnd = time(row.rating?.clearEnd);
  const upStart = time(night.visibleStart), upEnd = time(night.visibleEnd);
  // An older server leaves out one side; its hours above the minimum are then all there is to go by.
  if (clearStart === null || clearEnd === null || upStart === null || upEnd === null) return night.visibleHours * 3_600_000;
  return Math.min(clearEnd, upEnd) - Math.max(clearStart, upStart);
}

/** The first night after `afterKey` the Forecast page calls good, with the object up in its clear hours and the Moon
 *  not too close. */
export function nextObjectNight(rows: NightRow[], nights: GoodNight[], afterKey: string): { row: NightRow; night: GoodNight } | null {
  const byDate = new Map(nights.map(n => [n.date, n]));
  for (const row of rows) {
    const night = byDate.get(row.date);
    if (row.date <= afterKey || !night || !isGoodNight(row) || night.moonVerdict === 'warning') continue;
    if (sharedMs(row, night) >= MIN_SHARED_MS) return { row, night };
  }
  return null;
}

export type MoonOverNight = { kind: 'down' | 'up' } | { kind: 'rises' | 'sets'; at: Date };

/** What the Moon does between dusk and dawn. */
export function moonOverNight(start: Date, end: Date, lat: number, lon: number): MoonOverNight {
  // The upper edge on the horizon, refraction included.
  const isUp = (ms: number) => SunCalc.getMoonPosition(new Date(ms), lat, lon).altitude > -0.0145;
  const first = isUp(start.getTime());
  for (let ms = start.getTime(); ms <= end.getTime(); ms += 300_000) {
    if (isUp(ms) !== first) return { kind: first ? 'sets' : 'rises', at: new Date(ms) };
  }
  return { kind: first ? 'up' : 'down' };
}
