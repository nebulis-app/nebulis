/** Request bodies of the DWARF shooting schedule routes. The OpenAPI document is generated from these. */
import { z } from 'zod';
import { isPlausibleCalendarDate } from '../calendarDate.js';

export const DwarfExportBodySchema = z.object({
  /** Observing night, for the schedule's id and name. */
  night: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isPlausibleCalendarDate, 'That night is not a date on the calendar'),
  telescopeId: z.string().min(1).max(128),
  sessionIds: z.array(z.number().int().positive()).min(1).max(200),
  /** For blocks with no exposure or gain of their own. Stored on those blocks only once the schedule is on the telescope. */
  defaults: z.object({
    exposureSec: z.number().positive().max(3600).nullable().optional(),
    gain: z.number().int().min(0).max(1000).nullable().optional(),
  }).optional(),
  focusMode: z.union([z.literal(0), z.literal(1)]).optional(),
  /** Send again with true after the user confirmed replacing a conflicting schedule. */
  replace: z.boolean().optional(),
});
