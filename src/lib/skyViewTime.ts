import SunCalc from 'suncalc';
import { twilightMarksFor } from './plannerNight';

/**
 * The moment the sky view opens at. Stellarium keeps its own clock from there, so its URL decides the moment: the page is a
 * snapshot, not a live sky. At night that is now. During the day it opens at tonight's dark instead, because a daytime view
 * shows a blue sky and the telescope's field would be drawn on it.
 *
 * `twilightMarksFor` anchors a night to the evening of the date it is given, so at 3 AM it returns tonight's dusk, sixteen
 * hours ahead. The small hours still belong to the night that began yesterday evening, and that is the bug this guards
 * against: without it the telescope, high overhead at 3 AM, is drawn below the horizon under an evening sky.
 */
export function skyViewMoment(now: Date, latitude: number, longitude: number): Date {
  // Any time the sun is down counts, not only astronomical dark: at the edge of dawn the telescope is still imaging and the panel
  // should show that sky. The sun's own altitude is used rather than a night anchored to a date, so a viewer in another time zone
  // (or the small hours, when the anchor is yesterday) cannot move it by a day. Daylight is what would only show blue, and that is
  // where the planning fallback below comes in.
  const sunAltitude = (SunCalc.getPosition(now, latitude, longitude).altitude * 180) / Math.PI;
  if (sunAltitude < -0.833) return now;

  const marks = twilightMarksFor(now, latitude, longitude);
  const dusk = marks.astroEnd;
  const dawn = marks.astroStart;
  if (dusk === null) return now;
  // Daytime: open at tonight's dark, two hours after astronomical dusk; if that runs past dawn, the middle of the night.
  const target = new Date(dusk.getTime() + 2 * 60 * 60 * 1000);
  if (dawn !== null && target > dawn) return new Date((dusk.getTime() + dawn.getTime()) / 2);
  return target;
}
