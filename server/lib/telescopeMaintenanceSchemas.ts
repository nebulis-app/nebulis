/** The maintenance log's shapes, apart from its store so the OpenAPI spec can read them without the database. */
import { z } from 'zod';

export const MAINTENANCE_KINDS = ['cleaning', 'collimation', 'filter', 'camera', 'balance', 'focuser', 'other'] as const;
export type MaintenanceKind = typeof MAINTENANCE_KINDS[number];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const MaintenanceBodySchema = z.object({
  date: z.string().regex(DAY, 'date must be YYYY-MM-DD'),
  kind: z.enum(MAINTENANCE_KINDS),
  note: z.string().max(2000).default(''),
  night: z.string().regex(DAY, 'night must be YYYY-MM-DD').nullable().optional(),
});
export type MaintenanceBody = z.infer<typeof MaintenanceBodySchema>;

/** An edit: only the fields sent change. Not `MaintenanceBodySchema.partial()`, which keeps the note's default and
 *  would erase a note that was not sent. */
export const MaintenancePatchSchema = MaintenanceBodySchema.extend({ note: z.string().max(2000) }).partial();
