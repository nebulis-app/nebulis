/**
 * A mosaic sent as explicit panel targets rather than as planner sessions.
 *
 * The telescope's own mosaic can only scale one target's field up to 2x, so a large mosaic is laid out by the app
 * (`MosaicGeometry` in the Mac's NebulisStacking package) and sent as ordinary targets, one per panel. Each target has
 * its own name (`<object> r2c3`), position, start and length; the telescope runs them like any other plan.
 */
import { z } from 'zod';
import { zonedDateTimeToUtc } from '../timezone.js';
import type { PlanRunBlock } from './controlTypes.js';
import type { FirmwarePlan } from './native/planHandoff.js';
import type { PlanTarget } from './native/commands.js';

/** One panel of a mosaic, as the app laid it out. Minutes are after local midnight on the plan's date. */
export const PanelPlanPanelSchema = z.object({
  name: z.string().min(1).max(120),
  /** J2000, decimal hours. */
  raHours: z.number().min(0).lt(24),
  /** J2000, degrees. */
  decDegrees: z.number().min(-90).max(90),
  /** The telescope's dual-band filter for this panel. Required: the app decides it, the server does not guess. */
  lightPollutionFilter: z.boolean(),
  startMinute: z.number().int().min(0).max(2879),
  durationMinutes: z.number().int().min(1).max(1440),
});

/**
 * POST /plan-runs/telescope-panel-plan. `date` is the observing site's local calendar date the plan starts on;
 * the telescope takes a panel's start as minutes after that date's midnight, so a plan crossing midnight can run past 1440.
 */
export const PanelPlanBodySchema = z.object({
  telescopeId: z.string().min(1),
  date: z.string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be a local calendar date (YYYY-MM-DD)')
    // A regex lets 2026-13-40 through; the timezone helper would throw on it and turn a bad request into a 500.
    .refine(value => {
      const [year, month, day] = value.split('-').map(Number);
      if (![year, month, day].every(Number.isFinite) || month < 1 || month > 12 || day < 1) return false;
      // The last day of that month; day 0 of the next month is the month's end.
      return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
    }, 'date must be a real calendar date'),
  panels: z.array(PanelPlanPanelSchema).min(1).max(100),
  /** Focus again at every panel. Not used when `focusGuard` is on. */
  autofocus: z.boolean().default(false),
  /** Watch the focus for the whole mosaic: focus once at the start and again only when the stars soften, not at every panel. */
  focusGuard: z.boolean().nullable().optional(),
  /** Fold the arm and park when the plan ends. */
  parkWhenDone: z.boolean().default(false),
  /**
   * Seconds per frame. A firmware plan target carries no exposure of its own, so the telescope shoots at whatever its stack
   * exposure was last set to (10 s on a fresh one). When given, it is set just before the plan is sent. Left out, it is untouched.
   */
  exposureS: z.number().int().min(1).max(60).nullable().optional(),
});

export type PanelPlanBody = z.infer<typeof PanelPlanBodySchema>;
export type PanelPlanPanel = z.infer<typeof PanelPlanPanelSchema>;

/** The firmware's id for a panel target. Ten digits, like the ones the telescope's own app uses. */
export const panelTargetId = (index: number): number => 1_400_000_000 + Math.abs(Math.trunc(index)) % 600_000_000;

const firmwareDate = (date: string): string => date.replace(/-/g, '.');

/**
 * The firmware plan for these panels, in time order. The name, position, filter, start and length of each target are the
 * app's; the server only puts them in the shape the telescope takes, so the same list builds the plan in direct mode.
 */
export function buildPanelFirmwarePlan(panels: PanelPlanPanel[], date: string, name = 'Nebulis mosaic'): FirmwarePlan {
  const targets: PlanTarget[] = [...panels]
    .map(panel => panel)
    .sort((a, b) => a.startMinute - b.startMinute)
    .map((panel, index) => ({
      targetId: panelTargetId(index),
      name: panel.name,
      raHours: panel.raHours,
      decDegrees: panel.decDegrees,
      lightPollutionFilter: panel.lightPollutionFilter,
      startMinute: panel.startMinute,
      durationMinutes: panel.durationMinutes,
    }));
  return { name, date: firmwareDate(date), targets };
}

/**
 * The plan's panels as the pre-flight checks want them: a block each, with real instants for the altitude, Moon, cloud and
 * storage checks. Nothing here is a planner session, so the ids are the panel's place in the list.
 */
export function blocksFromPanels(panels: PanelPlanPanel[], date: string, timeZone: string): PlanRunBlock[] {
  return panels.map((panel, index) => {
    const startMs = zonedDateTimeToUtc(date, { hour: 0, minute: panel.startMinute }, timeZone).getTime();
    return {
      sessionId: index + 1,
      targetId: panelTargetId(index),
      objectId: panel.name,
      objectName: panel.name,
      raHours: panel.raHours,
      decDeg: panel.decDegrees,
      startMs,
      endMs: startMs + panel.durationMinutes * 60_000,
      filter: panel.lightPollutionFilter ? 'LP' : 'IRCUT',
      band: panel.lightPollutionFilter ? 'narrowband' : 'broadband',
      framingSetup: null,
      lightPollutionFilter: panel.lightPollutionFilter,
    };
  });
}
