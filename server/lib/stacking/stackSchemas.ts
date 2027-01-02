/** The bodies and answers of the stacking routes. The published spec is made from these. */
import { z } from 'zod';
import type { StackSpec } from './stackPlan.js';
import type { StackReport, StackRun } from './stackStore.js';

const night = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dates must be YYYY-MM-DD');
const dates = z.array(night).min(1).max(366);
const RejectionSchema = z.enum(['auto', 'strict', 'none']);

export const StackPlanBodySchema = z.object({
  dates,
  combineGains: z.boolean().default(false).describe('Put frames taken at different gains into one stack instead of one stack per gain'),
});
export const StackStartBodySchema = z.object({
  dates,
  stackIds: z.array(z.string().min(1).max(64)).min(1).max(100),
  rejection: RejectionSchema.default('auto').describe('How outliers (satellites, planes, hot pixels) are left out: auto, strict for more of them, none to keep everything'),
  combineGains: z.boolean().default(false).describe('Put frames taken at different gains into one stack instead of one stack per gain'),
});

const CalibrationStateSchema = z.enum(['matched', 'partial', 'missing', 'notNeeded']);
const CalibrationSchema = z.object({ dark: CalibrationStateSchema, flat: CalibrationStateSchema, bias: CalibrationStateSchema.describe('Covers flat darks too') });

export const PlannedStackSchema = z.object({
  id: z.string().describe('The same for the same telescope, filter, gain (or combined gains) and panel, so it can be sent back to start the stack'),
  filter: z.string().nullable(),
  rigLabel: z.string().nullable().describe('The telescope, when the nights hold frames of several'),
  panel: z.string().nullable().describe('Row-column of a mosaic panel'),
  gain: z.number().nullable().describe('The gain when every frame has the same one, otherwise null'),
  gains: z.array(z.number().nullable()).describe('Distinct gains in the stack, sorted. More than one when gains were combined.'),
  combineGains: z.boolean().describe('Whether frames of different gains were combined into this stack'),
  binning: z.number().nullable(),
  exposures: z.array(z.object({ seconds: z.number().nullable(), frames: z.number().int() })),
  nights: z.array(z.string()),
  totalFrames: z.number().int().describe('Frames that are kept. A stack needs at least 5.'),
  shotFrames: z.number().int().describe('All its frames, the rejected ones too'),
  exposureSec: z.number(),
  calibration: CalibrationSchema,
  bytesNeeded: z.number().describe('Free space the stack needs while it runs'),
});
export const StackPlanResponseSchema = z.object({
  stacks: z.array(PlannedStackSchema),
  unmeasured: z.number().int().describe('Frames with no grade yet. They count as kept.'),
  bytesFree: z.number().nullable().describe('Null when the system does not say'),
});

const ErrorSchema = z.object({
  code: z.enum(['invalidFits', 'unsupported', 'tooFewFrames', 'frameGone', 'frameChanged', 'noSpace', 'libraryUnreachable', 'objectGone', 'writeFailed', 'internal']),
  detail: z.string().nullable().describe('A file name or a system message, for the log'),
  frames: z.object({ usable: z.number().int(), unreadable: z.number().int(), total: z.number().int() }).optional()
    .describe('With tooFewFrames once the run had started. Older runs do not have it.'),
});
const ReportSchema = z.object({
  framesUsed: z.number().int(),
  framesTotal: z.number().int(),
  exposureSec: z.number(),
  leftOut: z.array(z.object({ name: z.string(), reason: z.enum(['unreadable', 'unsupported', 'size', 'pattern', 'fewStars', 'notAligned', 'smallOverlap', 'dim', 'brightSky']) })),
  calibration: CalibrationSchema,
  warnings: z.array(z.enum(['darkSize', 'flatSize', 'flatUnusable', 'calibrationUnreadable'])),
  coverage: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).nullable().describe('The area at least 90% of the frames reach'),
  reference: z.string().describe('The frame the others were lined up with'),
  fwhmPx: z.number().nullable().describe('Star width in pixels of the stack'),
  solved: z.boolean().describe('The file carries a sky position'),
  width: z.number().int(),
  height: z.number().int(),
  seconds: z.number(),
});

export const StackRunResponseSchema = z.object({
  id: z.string(),
  objectId: z.string(),
  specId: z.string(),
  nights: z.array(z.string()),
  filter: z.string().nullable(),
  panel: z.string().nullable(),
  rigLabel: z.string().nullable(),
  rejection: RejectionSchema,
  combineGains: z.boolean().describe('Whether frames of different gains were combined in this run'),
  state: z.enum(['queued', 'running', 'done', 'failed', 'canceled', 'interrupted']).describe('interrupted: the server stopped during the run'),
  stage: z.enum(['preparing', 'masters', 'stars', 'aligning', 'stacking', 'saving']).nullable().describe('Only while running'),
  done: z.number().int(),
  total: z.number().int(),
  error: ErrorSchema.nullable(),
  report: ReportSchema.nullable(),
  processedId: z.string().nullable().describe('The picture in Processed'),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export const StackRunsResponseSchema = z.object({ runs: z.array(StackRunResponseSchema) });

/** What the routes send: the plan without the server's paths, and a run without the star list, which only the server uses. */
export type PlannedStack = Omit<StackSpec, 'frames' | 'calibrations'> & { bytesNeeded: number };
export type StackRunView = Omit<StackRun, 'report'> & { report: Omit<StackReport, 'stars'> | null };

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const planned: Same<PlannedStack, z.infer<typeof PlannedStackSchema>> = true;
const run: Same<StackRunView, z.infer<typeof StackRunResponseSchema>> = true;
void [planned, run];
