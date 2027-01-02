/**
 * Request bodies of the Seestar control routes: `/telescopes/:id/control` (telescopeControl.ts),
 * `/telescopes/:id/scope` (telescopeScope.ts) and `/plan-runs` (planRun.ts). They live in lib, not
 * in the route files, so the published spec (routes/openapiSeestar.ts) is checked against the
 * same schemas the handlers validate with: tests/backend/openapiSeestarBodies.test.ts fails when a
 * documented body's fields, required list or allowed values differ from these.
 *
 * Adding a body here means mapping it to its operation in that test, or the test fails.
 */
import { z } from 'zod';
import { SOLAR_BODY_IDS } from '../solarSystem.js';
import { isPlausibleCalendarDate } from '../calendarDate.js';
import { DEC_BANDS } from './polarAlign.js';
import { KEEP_DAYS_OPTIONS } from './scopeLogStore.js';
import { PanelPlanPanelSchema } from './panelPlan.js';

const targetName = z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9 _.-]+$/, 'Use letters, numbers, spaces, dots, dashes and underscores only.');

// ---- /control ----------------------------------------------------------------------------------

/** /slew and /sync. */
export const coordinatesBody = z.object({
  /** Hours, 0 up to 24. */
  ra: z.number(),
  /** Degrees, -90 to 90. */
  dec: z.number(),
  /** The target's name, for the telescope's own folder and view. */
  name: targetName.optional(),
});

export const trackingBody = z.object({ on: z.boolean() });

export const nudgeBody = z.object({
  /** 0 = RA / azimuth axis, 1 = Dec / altitude axis. */
  axis: z.union([z.literal(0), z.literal(1)]),
  /** Degrees per second, signed. Clamped to the mount's maximum. */
  rate: z.number(),
  seconds: z.number(),
});

/** /focus and /filter. */
export const positionBody = z.object({ position: z.number() });

export const gainBody = z.object({ gain: z.number() });

export const centerBody = z.object({
  /** J2000 hours and degrees, as for /slew. */
  ra: z.number(),
  dec: z.number(),
  /** `centre` runs the telescope's own solve-and-correct. Accepted in either spelling. */
  mode: z.enum(['centre', 'center']).default('centre'),
  exposureS: z.number().min(0.5).max(30).optional(),
  /** The target's name, for the telescope's own view. */
  name: targetName.optional(),
});

/** Writes one of the telescope's own settings from the allowlist. */
export const writableSettingBody = z.object({
  key: z.string().trim().min(1).max(120),
  value: z.union([z.boolean(), z.number().finite(), z.string().max(64)]),
});

export const nativeImagingBody = z.object({
  target: z.object({ name: targetName, ra: z.number().min(0).lt(24), dec: z.number().min(-90).max(90) }).nullable().optional(),
  /** The telescope's own Moon, Sun or planet view, instead of a deep-sky stack. */
  solarSystem: z.enum(SOLAR_BODY_IDS).optional(),
  /** A Sun view is refused unless the person has confirmed the solar filter is fitted. */
  solarFilterConfirmed: z.boolean().optional(),
  exposureS: z.number().min(1).max(60),
  /** A native mosaic around the target: the telescope lays out and overlaps the panels. */
  mosaic: z.object({ scale: z.number().min(1.1).max(2).transform(value => Math.round(value * 10) / 10), angle: z.number().min(-180).max(180).default(0), starMapAngle: z.number().min(-180).max(180).default(0) }).optional(),
  lightPollutionFilter: z.boolean().optional(),
  autofocus: z.boolean().optional(),
  dither: z.boolean().optional(),
  /** Watch the star size and refocus by itself when the focus drifts. Deep-sky runs only. */
  focusGuard: z.boolean().optional(),
  /** Switch the dew heater on and off by itself from the site forecast while the run goes. */
  dewHeater: z.boolean().optional(),
  /** A planet view only: the telescope holds the planet in the middle from the start ("Center on target"). */
  centerOnTarget: z.boolean().optional(),
});

/** /native/focus-guard and /native/dew-heater. */
export const guardSwitchBody = z.object({ enabled: z.boolean() });

export const cameraBody = z.object({ camera: z.enum(['main', 'wide']) });

// ---- /scope ------------------------------------------------------------------------------------

export const noBody = z.object({});

export const armBody = z.object({
  action: z.enum(['open', 'close']),
  /**
   * Closing with this set parks the scope ready for a wedge, which polar alignment starts from. Left out, the scope parks in the mode it is
   * in now, so closing the arm never flips equatorial to alt-az (or back) by accident.
   */
  eqMode: z.boolean().optional(),
});

export const scopeDewHeaterBody = z.object({ on: z.boolean(), power: z.number().int().min(0).max(100).default(100) });

/** /reboot and /shutdown. */
export const confirmedBody = z.object({ confirm: z.literal(true, { error: 'Confirm to continue.' }) });

export const polarAlignBody = z.object({
  restart: z.boolean().default(true),
  decBand: z.number().int().refine(n => (DEC_BANDS as readonly number[]).includes(n), { error: 'Choose a band from 2 to 4.' }).default(3),
});

export const subsDeleteBody = z.object({ folders: z.array(z.string().min(1).max(255)).min(1).max(1000) });

// One list for the valid values: KEEP_DAYS_OPTIONS in scopeLogStore.ts. A
// second hand-written union here used to silently drift from it.
export const logSettingsBody = z.object({ keepDays: z.literal(KEEP_DAYS_OPTIONS) });

export const logRecordingBody = z.object({ on: z.boolean() });

export const sessionSyncBody = z.object({ includeSubFrames: z.boolean() });

// ---- /plan-runs --------------------------------------------------------------------------------

/** /plan-runs/preflight. */
export const planRunBody = z.object({
  telescopeId: z.string().min(1),
  sessionIds: z.array(z.number().int()).min(1).max(100),
  /** Plate solve and nudge the aim after each slew. Accepted for older clients; the telescope plan does this itself. */
  centre: z.boolean().default(true),
  /** The same switch under its American name. Either is accepted. */
  center: z.boolean().optional(),
  parkWhenDone: z.boolean().default(false),
});

export const telescopePlanBody = z.object({
  telescopeId: z.string().min(1),
  /** The Planner's blocks. Empty when the night is all mosaics. */
  sessionIds: z.array(z.number().int()).max(100).default([]),
  /** The site-local calendar date the panel start minutes count from. Required when `panels` is set. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be a local calendar date (YYYY-MM-DD)')
    .refine(isPlausibleCalendarDate, 'date must be a real calendar date').optional(),
  /** Mosaic panels, laid out and timed by the app. Sent in the same firmware plan as the sessions. */
  panels: z.array(PanelPlanPanelSchema).max(100).optional(),
  lightPollutionFilter: z.boolean().default(false),
  /** Focus again at every target. */
  autofocus: z.boolean().default(false),
  /** Fold the arm and park when the plan ends. */
  parkWhenDone: z.boolean().default(false),
  /** Watch the star size while the plan runs and, if the focus drifts, stop the plan, refocus and send the rest of it again. */
  focusGuard: z.boolean().default(false),
  /** Switch the dew heater on and off by itself from the site forecast until the plan ends. */
  dewHeater: z.boolean().default(false),
  /** Seconds per frame for the whole plan. A firmware target carries none, so mosaics set it before the plan goes out. */
  exposureS: z.number().int().min(1).max(60).nullable().optional(),
}).refine(v => v.sessionIds.length > 0 || (v.panels?.length ?? 0) > 0, { message: 'A plan needs at least one target.' })
  .refine(v => !v.panels?.length || v.date !== undefined, { message: 'A plan with panels needs the date their start minutes count from.' });
