/** Request bodies for the linked-folder routes. Web and Mac send them. */
import { z } from 'zod';
import { isValidRefreshInterval } from './librarySources.js';

/** The telescope a folder was shot with. null is "not sure / mixed sources". */
const telescopeFields = {
  telescopeId: z.string().min(1).max(100).nullable().optional(),
  opticalConfigId: z.string().min(1).max(100).nullable().optional(),
};

export const LinkScanBodySchema = z.object({
  rootPath: z.string().min(1, 'rootPath is required'),
  importSubFrames: z.boolean().optional(),
  importFits: z.boolean().optional(),
});

export const LinkCommitBodySchema = LinkScanBodySchema.extend({
  label: z.string().trim().min(1).max(120),
  /** Measure the folder's sub-frames during the nightly maintenance. */
  analyzeFrames: z.boolean().optional(),
  /** Minutes between automatic rescans; omitted or null is a one-time link. */
  refreshIntervalMin: z.number().int().refine(isValidRefreshInterval, 'Pick one of the listed refresh intervals').nullable().optional(),
  ...telescopeFields,
  /** Review-screen decisions for this one commit, keyed by directory relative
   *  to rootPath ('' is the root itself). */
  overrides: z.array(z.discriminatedUnion('action', [
    z.object({ dirPath: z.string(), action: z.literal('assign'), objectId: z.string().min(1).max(64) }),
    z.object({ dirPath: z.string(), action: z.literal('ignore') }),
  ])).max(5000).optional(),
});

export const LinkPatchBodySchema = z.object({
  label: z.string().optional(),
  refreshIntervalMin: z.number().int().nullable().optional(),
  analyzeFrames: z.boolean().optional(),
  ...telescopeFields,
}).refine(b => Object.values(b).some(v => v !== undefined), 'Nothing to change');

export const LINK_WIRE_REQUEST_SCHEMAS = { LinkCommitBodySchema, LinkPatchBodySchema };
