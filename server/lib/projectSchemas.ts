/**
 * Request and response shapes of the projects routes (see routes/projects.ts and lib/projects.ts).
 */
import { z } from 'zod';
import type { LooseObject, LooseObjects, ProjectDetail, ProjectSummary } from './projects.js';

const night = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dates must be YYYY-MM-DD');
const nights = z.array(night).max(3660);
const name = z.string().trim().min(1).max(200);

export const ProjectPostBodySchema = z.object({
  objectId: z.string().min(1).max(200),
  /** Left out or null: the object's name. */
  name: name.nullable().optional(),
  includeNewNights: z.boolean().nullable().optional(),
  /** The nights to take, of the ones the object has. Left out or null: all of them. */
  nights: nights.nullable().optional(),
});

export const ProjectPatchBodySchema = z.object({
  name: name.optional(),
  notes: z.string().max(20000).optional(),
  includeNewNights: z.boolean().optional(),
  /** Null clears the choice. */
  finalImageId: z.string().min(1).max(100).nullable().optional(),
  finished: z.boolean().optional(),
});

export const ProjectNightsBodySchema = z.object({
  dates: z.array(night).min(1).max(3660),
  included: z.boolean(),
});

export type ProjectPostBody = z.infer<typeof ProjectPostBodySchema>;
export type ProjectPatchBody = z.infer<typeof ProjectPatchBodySchema>;

const GoalSchema = z.object({
  goalSec: z.number(),
  doneSec: z.number().describe('Time towards the goal; each filter counts no further than its own goal'),
  leftSec: z.number(),
}).nullable().describe("The object's integration goals, over all its nights. Null without goals.");

/** What one or more nights hold. */
const figures = {
  frames: z.number().int().describe('Frames shot, from the sub-frames here or the telescope\'s own record'),
  exposureSec: z.number().describe('Time shot'),
  subFrames: z.number().int().describe('Sub-frames in the library, which can be stacked'),
  subFrameSec: z.number().describe('Time of those sub-frames'),
};

const summaryShape = {
  id: z.string(),
  objectId: z.string(),
  objectName: z.string(),
  name: z.string(),
  status: z.enum(['finished', 'planning', 'collecting', 'needsSubs', 'ready', 'stacked', 'pictureReady']),
  finishedAt: z.string().nullable(),
  includeNewNights: z.boolean().describe('Nights imported later join by themselves'),
  nights: z.array(z.string()).describe('The nights in the project, newest first'),
  ...figures,
  unstackedNights: z.number().int().describe('Nights with sub-frames that no picture was made from'),
  goal: GoalSchema,
  pictureUrl: z.string().nullable().describe("The final picture, else the newest; null to show the object's own"),
  updatedAt: z.string(),
};

export const ProjectSummaryResponseSchema = z.object(summaryShape);

const PictureSchema = z.object({
  id: z.string(),
  title: z.string(),
  originalName: z.string(),
  source: z.string(),
  date: z.string().nullable(),
  runDates: z.array(z.string()).nullable(),
  uploadedAt: z.string(),
  url: z.string(),
  path: z.string(),
  thumbUrl: z.string().nullable(),
  previewUrl: z.string().nullable(),
});

export const ProjectDetailResponseSchema = z.object({
  ...summaryShape,
  notes: z.string(),
  finalImageId: z.string().nullable(),
  finalIsCurrent: z.boolean().describe('The final picture is an edit and no FITS stack is newer, so nothing is left to process'),
  stackable: z.boolean().describe('False for captures that are never stacked, such as Star Trails'),
  objectNights: z.array(z.object({
    date: z.string(),
    included: z.boolean(),
    ...figures,
    filters: z.array(z.string()),
    pictured: z.boolean().describe('A picture was made from this night'),
  })).describe('Every night of the object that has a picture or frames, newest first, in the project or not'),
  pictures: z.array(PictureSchema).describe("Pictures made from any of the project's nights, and the final picture"),
});

export const LooseObjectResponseSchema = z.object({
  objectId: z.string(),
  objectName: z.string(),
  nights: z.array(z.string()).describe('Nights with sub-frames here that no project holds, newest first'),
  ...figures,
  goals: z.array(z.object({
    filter: z.string().nullable(),
    goalSec: z.number(),
    doneSec: z.number(),
  })).describe("The object's integration goals, one per filter, over all its nights"),
  projects: z.array(z.object({ id: z.string(), name: z.string() })).describe('Unfinished projects of this object, to add the nights to'),
});

export const LooseObjectsResponseSchema = z.object({
  total: z.number().int(),
  objects: z.array(LooseObjectResponseSchema),
  noSubsTotal: z.number().int(),
  noSubs: z.array(LooseObjectResponseSchema.pick({ objectId: true, objectName: true, nights: true, frames: true, exposureSec: true }))
    .describe('Objects whose nights outside projects have no sub-frames here, so there is nothing to stack. The figures are what was shot'),
});

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const summary: Same<ProjectSummary, z.infer<typeof ProjectSummaryResponseSchema>> = true;
const detail: Same<keyof ProjectDetail, keyof z.infer<typeof ProjectDetailResponseSchema>> = true;
const loose: Same<LooseObject, z.infer<typeof LooseObjectResponseSchema>> = true;
const looseList: Same<LooseObjects, z.infer<typeof LooseObjectsResponseSchema>> = true;
void [summary, detail, loose, looseList];
