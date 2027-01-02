/**
 * The night the Planner and Explore plan for, and the windows inside it. These lived in
 * routes/planner.ts and routes/explore.ts imported them from there; they are shared rules, so
 * they live in lib. "Which night is tonight" itself is `observingNightDateKey` /
 * `observingNightAnchor` in telescopeFiles.ts, the one home of the 07:00 rollover.
 */
import type { getNightWindow } from './astroCalc.js';
import { moonUpIntervals } from './moonTimes.js';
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

/**
 * When the Moon is up around the timeline, for the Planner to trim to what it draws. Reaches well past both ends: the page
 * pads its timeline, by hours on a short night, and an interval cut at sunrise would read there as a moonset.
 */
export function plannerMoonIntervals(timeline: { start: Date; end: Date }, lat: number, lon: number): Array<{ start: string; end: string }> {
  const margin = 12 * 60 * 60_000;
  return moonUpIntervals(new Date(timeline.start.getTime() - margin), new Date(timeline.end.getTime() + margin), lat, lon)
    .map(m => ({ start: m.start.toISOString(), end: m.end.toISOString() }));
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
