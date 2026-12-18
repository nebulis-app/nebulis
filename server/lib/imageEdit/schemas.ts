/** What an edit does to one picture. Saved per source picture and applied by lib/imageEdit/pipeline.ts. */
import { z } from 'zod';

const trim = z.number().min(0).max(0.95);
/** At least this share of the width and of the height is kept. */
const KEPT = 0.049;
/** A part of the picture, in shares of its width and height from the top left. */
const RegionSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().min(0.01).max(1), height: z.number().min(0.01).max(1) });
export type Region = z.infer<typeof RegionSchema>;
const amount = z.number().min(-1).max(1);

export const RecipeSchema = z.object({
  /** Shares of the width or height cut from each side. Null keeps the whole picture. */
  crop: z.object({ left: trim, top: trim, right: trim, bottom: trim })
    .refine(c => 1 - c.left - c.right >= KEPT && 1 - c.top - c.bottom >= KEPT, 'The crop leaves almost nothing')
    .nullable().optional().transform(v => v ?? null),
  /** Takes the sky's glow and vignetting away. Null leaves it. */
  background: z.object({ method: z.enum(['native', 'graxpert']), smoothing: z.number().min(0).max(1) })
    .nullable().optional().transform(v => v ?? null),
  color: z.object({ neutralSky: z.boolean(), starBalance: z.boolean() }).nullable().optional().transform(v => v ?? null),
  /** Takes noise out. Null leaves it. */
  denoise: z.object({ method: z.enum(['native', 'graxpert']), strength: z.number().min(0).max(1) })
    .nullable().optional().transform(v => v ?? null),
  /** Null for a picture that is already stretched. */
  stretch: z.object({
    /** Where the sky lands, 0 black to 1 white. */
    background: z.number().min(0.02).max(0.4),
    /** How many deviations under the sky the black point sits. */
    blackSigma: z.number().min(0).max(4),
    /** One curve for all three colors. */
    linked: z.boolean(),
  }).nullable().optional().transform(v => v ?? null),
  adjust: z.object({ brightness: amount, contrast: amount, saturation: z.number().min(0).max(2) }),
});

export type Recipe = z.infer<typeof RecipeSchema>;

export const ToolIdSchema = z.enum(['graxpert', 'starnet']);
export const ToolPathBodySchema = z.object({ path: z.string().max(1000).nullable().optional().transform(v => v?.trim() || null) });

export const RecipeBodySchema = z.object({ recipe: RecipeSchema });
export const PreviewBodySchema = z.object({
  recipe: RecipeSchema,
  size: z.number().int().min(200).max(2400),
  /** Only this part of the cropped picture, for a look at full size. */
  region: RegionSchema.nullable().optional().transform(v => v ?? null),
});
export const ExportBodySchema = z.object({ recipe: RecipeSchema, format: z.enum(['jpeg', 'tiff']) });
