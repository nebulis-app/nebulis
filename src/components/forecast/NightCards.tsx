/** The cards for the nights after one night: the Forecast page's "Nights ahead" and the Planner's weather popup. */
import type { ForecastHour, NightRating } from '../../lib/api/planner';
import { hoursForNight, nextDateKey } from '../../lib/forecastNights';
import { nightRows } from '../../lib/nightRows';
import { useOutlook } from '../../hooks/useOutlook';
import { NightOutlookCard } from './NightOutlookCard';

interface Props {
  siteId: string | null;
  nightRatings: NightRating[];
  /** Every hour the forecast knows about. */
  hourly: ForecastHour[];
  /** Only nights after this one get a card, YYYY-MM-DD. */
  afterKey: string;
  isDark: boolean;
  windUnit: 'mph' | 'kmh';
  timeZone?: string;
}

export function NightCards({ siteId, nightRatings, hourly, afterKey, isDark, windUnit, timeZone }: Props) {
  const { data } = useOutlook(siteId);
  const rows = nightRows(nightRatings, data?.nights ?? [], nextDateKey(afterKey));
  const cards = rows.flatMap(row => (row.rating ? [{ night: row.rating, contradicts: row.contradicts }] : []));
  if (cards.length === 0) return null;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map(({ night, contradicts }) => (
        <NightOutlookCard
          key={night.date}
          night={night}
          contradicts={contradicts}
          hours={hoursForNight(hourly, night.date, timeZone)}
          isDark={isDark}
          windUnit={windUnit}
          timeZone={timeZone}
        />
      ))}
    </div>
  );
}
