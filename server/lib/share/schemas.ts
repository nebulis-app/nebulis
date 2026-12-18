// Request shapes for albums and shared links. They live here so the routes
// validate with the same schemas the OpenAPI spec is generated from (the
// telescopeSchemas.ts / gearSchemas.ts pattern).

import { z } from 'zod';

export const ALBUM_TITLE_MAX = 120;
export const ALBUM_DESCRIPTION_MAX = 600;
export const ALBUM_MAX_IMAGES = 100;
/** How many a share link publishes: the first ones in album order. Keeps a page light enough for a home upload link. */
export const SHARE_MAX_IMAGES = 15;
export const LIFETIME_DAYS = [7, 30, 90] as const;

/** A processed image id, or a telescope stack's (see pictures.ts). */
const imageId = z.string().min(1).max(200);

export const AlbumImagesSchema = z.array(imageId).max(ALBUM_MAX_IMAGES);

/** What a smart album holds (see smartAlbums.ts). Every rule must hold; one left out does not narrow anything. */
export const AlbumRulesSchema = z.object({
  type: z.enum(['any', 'galaxies', 'nebulae', 'clusters', 'other']).default('any'),
  /** The year the picture was taken; null for any. */
  year: z.number().int().min(1900).max(2200).nullable().optional().transform(v => v ?? null),
  catalog: z.enum(['any', 'messier', 'caldwell', 'ngc', 'ic', 'sharpless']).default('any'),
  favorites: z.boolean().default(false),
  processed: z.boolean().default(false),
  bestPerObject: z.boolean().default(false),
});
export type AlbumRules = z.infer<typeof AlbumRulesSchema>;

export const AlbumSmartPreviewSchema = z.object({ rules: AlbumRulesSchema });

export const AlbumCreateSchema = z.object({
  title: z.string().max(ALBUM_TITLE_MAX).optional(),
  description: z.string().max(ALBUM_DESCRIPTION_MAX).optional(),
  /** Ordered. Duplicates are dropped, keeping the first position. */
  imageIds: AlbumImagesSchema.optional(),
  /** Must be in `imageIds` when set. Null clears it. */
  coverImageId: imageId.nullable().optional(),
  /** Set on a smart album, which takes no `imageIds` or `coverImageId`. Null or left out: unchanged. */
  rules: AlbumRulesSchema.nullable().optional(),
});

export const AlbumPatchSchema = AlbumCreateSchema;

export const AlbumFromObjectSchema = z.object({ objectId: z.string().min(1).max(120) });

export const ShareLanguageSchema = z.enum(['en', 'de', 'es', 'fr', 'nl']);
export type ShareLanguage = z.infer<typeof ShareLanguageSchema>;

export const ShareCreateSchema = z.object({
  albumId: z.string().min(1).max(200),
  lifetimeDays: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30),
  countViews: z.boolean().optional(),
  fullSize: z.boolean().optional(),
  /** The owner's language, published beside English. */
  lang: ShareLanguageSchema.default('en'),
});

/** Updating a page restarts its time. Omitted keeps the length it was published with. */
export const ShareUpdateSchema = z.object({
  lifetimeDays: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
});

export const ShareSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  publicUrl: z.string().max(300).optional(),
  /** Limit the public name to share pages. A new address picks its own default. */
  shareOnly: z.boolean().optional(),
});

export type AlbumCreateInput = z.infer<typeof AlbumCreateSchema>;
export type AlbumPatchInput = z.infer<typeof AlbumPatchSchema>;
export type ShareCreateInput = z.infer<typeof ShareCreateSchema>;
