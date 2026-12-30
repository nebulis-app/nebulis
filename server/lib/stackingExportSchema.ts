import { MAX_NAME_TEMPLATE_LENGTH, nameTemplateProblem } from './library/exportNames.js';
import { z } from 'zod';

/** Body of both stacking-export routes. The Mac app sends it too, so it is held by the wire contract. */
export const StackingExportSchema = z.object({
  dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dates must be YYYY-MM-DD')).min(1).max(366),
  includeNotKept: z.boolean().optional(),
  /** Treat every light as already calibrated: no calibration frames are matched or exported. */
  precalibrated: z.boolean().optional(),
  layout: z.enum(['wbpp', 'siril']).optional(),
  /** Only these lights, by file name (a project's kept frames). The plan then lists each with its place in the export. */
  lightFiles: z.array(z.string().min(1).max(255)).min(1).max(20_000).optional(),
  /** Leave the lights out of the ZIP: the caller has them, and puts them where the plan's `lightFiles` says. */
  omitLights: z.boolean().optional(),
  /** Names for the lights in the copies, e.g. `{object}_{night}_{filter}_{exposure}_{n}` (lib/library/exportNames.ts).
   *  Missing, null or blank: the files keep their own names. */
  nameTemplate: z.string().max(MAX_NAME_TEMPLATE_LENGTH).nullable().optional()
    .superRefine((t, ctx) => {
      const problem = t?.trim() ? nameTemplateProblem(t.trim()) : null;
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    }),
});
