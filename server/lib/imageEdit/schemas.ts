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
  color: z.object({
    neutralSky: z.boolean(),
    starBalance: z.boolean(),
    /** Takes out green that is brighter than both red and blue, which no nebula has. Older recipes have none. */
    greenCast: z.boolean().default(false),
    /** With `greenCast`, holds green to the middle of red and blue everywhere. Turns teal blue, so it is for red nebulae. Older recipes have none. */
    greenFull: z.boolean().default(false),
    /** Red, green and blue gains from matching the stars to a star catalog (see colorMatch.ts). When set they replace the star balance. Older recipes have none. */
    catalog: z.tuple([z.number().min(0.2).max(5), z.literal(1), z.number().min(0.2).max(5)]).nullable().optional().transform(v => v ?? null),
  }).nullable().optional().transform(v => v ?? null),
  /** Brings the stars down, 0 not at all to 1 as far as it goes. Null leaves them. Older recipes have none. */
  stars: z.object({
    reduce: z.number().min(0).max(1),
    /** The owner's own StarNet, or the built-in way. Older recipes have none. */
    method: z.enum(['native', 'starnet']).default('native'),
    /** With StarNet: stretches the stars on their own and puts them back over the stretched starless picture, 0 gently to 1 as far as it goes. Null stretches both together. Older recipes have none. */
    putBack: z.number().min(0).max(1).nullable().optional().transform(v => v ?? null),
  }).nullable().optional().transform(v => v ?? null),
  /** Undoes some of the blur, the object and the stars each by their own amount, 0 none to 1 the most. Null leaves it. Older recipes have none. */
  sharpen: z.object({ objects: z.number().min(0).max(1), stars: z.number().min(0).max(1) })
    .nullable().optional().transform(v => v ?? null),
  /** Takes noise out. Null leaves it. */
  denoise: z.object({
    method: z.enum(['native', 'graxpert']),
    strength: z.number().min(0).max(1),
    /** With the built-in way: how much of the brightness noise goes in the empty sky, when that is more than `strength`. Older recipes have none. */
    sky: z.number().min(0).max(1).default(0),
  })
    .nullable().optional().transform(v => v ?? null),
  /** Null for a picture that is already stretched. */
  stretch: z.object({
    /** Where the sky lands, 0 black to 1 white. */
    background: z.number().min(0.02).max(0.4),
    /** How many deviations under the sky the black point sits. */
    blackSigma: z.number().min(0).max(4),
    /** One curve for all three colors. */
    linked: z.boolean(),
    /** How much the faint part, over the sky, is brightened: 0 none, 1 the most. Older recipes have none. */
    lift: z.number().min(0).max(1).default(0),
    /** How much room the bright part is given, so a core keeps its detail: 0 none, 1 the most. Older recipes have none. */
    shoulder: z.number().min(0).max(1).default(0),
    /** Gives the brightest broad part of the object a much gentler stretch, so its detail is not washed out: 0 none, 1 the most. Older recipes have none. */
    coreProtect: z.number().min(0).max(1).default(0),
    /** Protects the core with a curve, by each pixel's own brightness, in place of a soft mask over it. The mask can leave a dark ring round a galaxy's core. Older recipes have the mask. */
    coreCurve: z.boolean().default(false),
    /** Brings a broad core that is too bright for the stretch down into its range, with its detail and color: 0 none, 1 the most. Older recipes have none. */
    coreDetail: z.number().min(0).max(1).default(0),
  }).nullable().optional().transform(v => v ?? null),
  adjust: z.object({
    brightness: amount,
    contrast: amount,
    saturation: z.number().min(0).max(2),
    /** Brings out the structure inside a bright object: 0 none, 1 the most. Older recipes have none. */
    localContrast: z.number().min(0).max(1).default(0),
    /** Lowers the broad haze over the picture and round bright stars: 0 none, 1 the most. Older recipes have none. */
    veil: z.number().min(0).max(1).default(0),
    /** Moves black up to the sky, by this many of the sky's own grain above it: 0 leaves the sky. Older recipes have none. */
    skyCut: z.number().min(0).max(2).default(0),
    /** Lowers the sky toward a very dark gray, never to black, so faint light in it stays: 0 leaves the sky, 1 the most. Older recipes have none. */
    skyDark: z.number().min(0).max(1).default(0),
    /** Gives pink stars their green back: 0 none, 1 the most. Older recipes have none. */
    starColor: z.number().min(0).max(1).default(0),
    /** Gives faint red gas the red that the gray of the sky thins out: 0 none, 1 the most. Older recipes have none. */
    gasColor: z.number().min(0).max(1).default(0),
  }),
});

export type Recipe = z.infer<typeof RecipeSchema>;

export const ColorLookupBodySchema = z.object({ enabled: z.boolean() });

export const ToolIdSchema = z.enum(['graxpert', 'starnet']);
export const ToolPathBodySchema = z.object({ path: z.string().max(1000).nullable().optional().transform(v => v?.trim() || null) });

/** A picture among a night's own files, by library path. */
export const FromFileBodySchema = z.object({ path: z.string().min(1).max(2000) });

export const RecipeBodySchema = z.object({ recipe: RecipeSchema });
export const PreviewBodySchema = z.object({
  recipe: RecipeSchema,
  size: z.number().int().min(200).max(2400),
  /** Only this part of the cropped picture, for a look at full size. */
  region: RegionSchema.nullable().optional().transform(v => v ?? null),
  /** False shows what there is without running GraXpert or StarNet, as when a picture is only opened. */
  startTools: z.boolean().nullable().optional().transform(v => v ?? true),
});
export const SnapshotBodySchema = z.object({ name: z.string().trim().min(1).max(60), recipe: RecipeSchema });
/** Process every FITS picture of an object the same way: with Auto for each (either look), or with a snapshot's settings. */
export const BatchBodySchema = z.object({
  objectId: z.string().min(1),
  /** Only these pictures. Left out, every FITS picture of the object. */
  imageIds: z.array(z.string().min(1)).max(200).optional(),
  use: z.union([z.literal('auto'), z.literal('vivid'), z.object({ snapshotId: z.string().min(1) })]),
  format: z.enum(['jpeg', 'png', 'tiff']),
});
export const ExportBodySchema = z.object({ recipe: RecipeSchema, format: z.enum(['jpeg', 'png', 'tiff']) });
