/** Request shape of the board route (routes/board.ts, lib/board.ts). */
import { z } from 'zod';
import { BOARD_STAGES, PROJECT_STAGES, type Board, type BoardProject } from './board.js';
import { LooseObjectsResponseSchema, ProjectSummaryResponseSchema } from './projectSchemas.js';

export const BoardMoveBodySchema = z.object({
  /** The column to put the project in; null gives it back to the board, which places it from the project itself. */
  stage: z.enum(PROJECT_STAGES as [string, ...string[]]).nullable(),
});

export type BoardMoveBody = z.infer<typeof BoardMoveBodySchema>;

// ── Response shapes, checked against lib/board.ts below ──────────────────────

const stage = z.enum(BOARD_STAGES as unknown as [string, ...string[]]);

export const BoardProjectResponseSchema = ProjectSummaryResponseSchema.extend({
  stage: stage.describe('The column it shows in'),
  autoStage: stage.describe('The column the board would pick by itself'),
  movedAt: z.string().nullable().describe('When the owner put it in its column by hand; null when the board placed it'),
  publication: z.object({
    astrobinUrl: z.string().nullable(),
    astrobinAt: z.string().nullable(),
    redditUrl: z.string().nullable(),
    redditAt: z.string().nullable(),
  }).nullable().describe("The published picture's addresses: the final picture's, else the latest published one"),
  nightsSincePublished: z.number().int().describe('Nights of the project newer than its first publication'),
});

export const BoardResponseSchema = z.object({
  stages: z.array(stage).describe('The columns, in the order of the flow'),
  projects: z.array(BoardProjectResponseSchema),
  loose: LooseObjectsResponseSchema.describe('The data no project holds yet (the New nights column)'),
});

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const card: Same<keyof BoardProject, keyof z.infer<typeof BoardProjectResponseSchema>> = true;
const board: Same<keyof Board, keyof z.infer<typeof BoardResponseSchema>> = true;
void [card, board];
