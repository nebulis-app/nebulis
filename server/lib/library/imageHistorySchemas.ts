import { z } from 'zod';
import type { ImageVersionSummary } from './imageVersions.js';

/**
 * The image version history API's response shapes, next to the lib types they mirror
 * (the house rule: a schema lives in `server/lib`, and the OpenAPI spec generates
 * from it rather than being retyped in the route file). `Missing` stops the build when
 * a field is added to the type and the schema does not follow, so the spec cannot
 * silently drift from what the server sends.
 */
export const imageVersionSummarySchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  bytes: z.number(),
  mimeType: z.string(),
  /** True for the untouched state the first overwrite preserved. */
  isOriginal: z.boolean(),
  /** True when this version holds the same bytes as the picture does now. */
  isCurrent: z.boolean(),
});

export const imageHistoryResponseSchema = z.object({
  /** Newest first. */
  versions: z.array(imageVersionSummarySchema),
});

export const imageHistoryRestoreResponseSchema = z.object({
  /** False when the live bytes already matched, so nothing was written and no version was added. */
  restored: z.boolean(),
  bytes: z.number(),
});

export const imageHistoryDeletedResponseSchema = z.object({
  deleted: z.boolean(),
  bytes: z.number(),
});

type Missing<Type, Schema extends z.ZodType> = Exclude<keyof Type, keyof z.infer<Schema>>;
const versionFieldsDocumented: [Missing<ImageVersionSummary, typeof imageVersionSummarySchema>] extends [never] ? true : never = true;
void versionFieldsDocumented;
