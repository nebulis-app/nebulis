import { useMemo, type ComponentProps } from 'react';
import { AltitudeChart } from './AltitudeChart';
import { useActiveWindowPrefs } from '../hooks/useActiveWindowPrefs';
import { nightWindowFor, plannerToday } from '../lib/nightWindow';

type Props = Omit<ComponentProps<typeof AltitudeChart>, 'peakWithin'> & {
  /** Another night picked in the Planner: its imaging window. Left out, the chart is tonight's. */
  night?: { start: Date; end: Date };
};

/** Tonight's altitude chart with its peak read over the site's imaging window, the hours every "peaks at" line beside it
 *  uses. Without it the chart names the highest point of the whole night, which can fall in twilight. */
export function TonightAltitudeChart({ night: picked, ...props }: Props) {
  const { lat, lon, timeZone } = props;
  const windowPrefs = useActiveWindowPrefs();
  const tonight = useMemo(
    () => nightWindowFor(plannerToday(new Date(), timeZone), lat, lon, windowPrefs) ?? undefined,
    [lat, lon, timeZone, windowPrefs],
  );
  return picked
    ? <AltitudeChart {...props} at={picked.start} peakWithin={picked} />
    : <AltitudeChart {...props} peakWithin={tonight} />;
}
