/**
 * The night the Planner and Explore plan for, and the windows inside it. These lived in
 * routes/planner.ts and routes/explore.ts imported them from there; they are shared rules, so
 * they live in lib. "Which night is tonight" itself is `observingNightDateKey` /
 * `observingNightAnchor` in telescopeFiles.ts, the one home of the 07:00 rollover.
 */
import type { getNightWindow } from './astroCalc.js';
import { zonedDateTimeToUtc } from './timezone.js';

type Night = ReturnType<typeof getNightWindow>;

/**
 * A YYYY-MM-DD date as the UTC instant of local noon in `timeZone`. Local noon keeps the day
 * boundary unambiguous and gives getNightWindow a clean anchor: the night that starts that
 * evening, not the previous night.
 */
export function parseLocalNoon(yyyymmdd: string, timeZone?: string | null): Date {
  return zonedDateTimeToUtc(yyyymmdd, { hour: 12 }, timeZone);
}

/** The site's imaging window for the night (what "dark" means in the Planner), null when the site's settings leave none. */
export function resolvePlannerDarkWindow(night: Night): { start: Date; end: Date } | null {
  return night.imaging ? { start: night.imaging.start, end: night.imaging.end } : null;
}

export function resolvePlannerTimelineWindow(night: Night): { start: Date; end: Date } | null {
  // Always use sunset→sunrise for the droppable timeline so users can schedule
  // twilight sessions. The dark window is shown as markers inside this wider
  // range but does not constrain where blocks can be placed.
  const start = night.sunset ?? night.dusk ?? resolvePlannerDarkWindow(night)?.start;
  const end = night.sunrise ?? night.dawn ?? resolvePlannerDarkWindow(night)?.end;
  if (!start || !end || end.getTime() <= start.getTime()) return null;
  return { start, end };
}
