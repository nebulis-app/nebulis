/**
 * The one clock the control center runs on: the observing site's time. Dusk, plan blocks and "how the night went" are about the
 * sky over the telescope, so every card writes its times in that zone, whatever zone the viewing computer is in. Outside the
 * control center (no provider) the zone is unset and times stay on the device's clock.
 */
import { createContext, useContext, useMemo } from 'react';
import { formatClock, formatDate, formatDateTime } from '../lib/formatLocale';

export const ControlZoneContext = createContext<string | undefined>(undefined);

export function useControlClock() {
  const zone = useContext(ControlZoneContext);
  return useMemo(() => ({
    zone,
    clock: (date: Date) => formatClock(date, zone),
    day: (date: Date, options: Intl.DateTimeFormatOptions = {}) => formatDate(date, { ...options, timeZone: zone }),
    dateTime: (date: Date, options?: Intl.DateTimeFormatOptions) => formatDateTime(date, options, zone),
  }), [zone]);
}
