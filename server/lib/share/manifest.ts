// Everything a share page may say, written beside its pictures and read back by
// the public listener. `.strict()` is the point: an unknown field is refused,
// so a private value cannot ride along by accident.
import { z } from 'zod';
import { ALBUM_DESCRIPTION_MAX, ALBUM_TITLE_MAX, LIFETIME_DAYS, SHARE_MAX_IMAGES, ShareLanguageSchema } from './schemas.js';

const text = (max: number) => z.string().max(max);

export const ShareRigSchema = z.object({
  telescope: text(80),
  camera: text(80).nullable(),
  filters: z.array(text(64)).max(16),
  mount: text(40).nullable(),
}).strict();

export const ShareAboutSchema = z.object({
  constellation: text(40).nullable(),
  ra: text(20).nullable(),
  dec: text(20).nullable(),
  distanceLy: z.number().nonnegative().nullable(),
  description: text(2000).nullable(),
}).strict();

export const ShareImageManifestSchema = z.object({
  title: text(120),
  /** The catalog's name, which the title may replace. */
  objectName: text(120).optional(),
  designation: text(40),
  objectType: text(40),
  /** The site's observing date, YYYY-MM-DD. */
  capturedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  integrationSeconds: z.number().int().nonnegative(),
  frameCount: z.number().int().nonnegative(),
  filter: text(64).nullable(),
  rig: ShareRigSchema.nullable(),
  about: ShareAboutSchema.nullable(),
}).strict();

export const ShareAlbumManifestSchema = z.object({
  title: text(ALBUM_TITLE_MAX),
  description: text(ALBUM_DESCRIPTION_MAX),
  /** Index into `images`. */
  cover: z.number().int().nonnegative(),
  lifetimeDays: z.union(LIFETIME_DAYS.map(d => z.literal(d)) as [z.ZodLiteral<7>, z.ZodLiteral<30>, z.ZodLiteral<90>]),
  /** The owner's language, published beside English. */
  lang: ShareLanguageSchema,
  countViews: z.boolean(),
  fullSize: z.boolean(),
  /** Across the album, each night once. Only the instance knows the nights. */
  totalIntegrationSeconds: z.number().int().nonnegative().optional(),
  images: z.array(ShareImageManifestSchema).min(1).max(SHARE_MAX_IMAGES),
}).strict();

export type ShareRig = z.infer<typeof ShareRigSchema>;
export type ShareAbout = z.infer<typeof ShareAboutSchema>;
export type ShareImageManifest = z.infer<typeof ShareImageManifestSchema>;
export type ShareAlbumManifest = z.infer<typeof ShareAlbumManifestSchema>;
