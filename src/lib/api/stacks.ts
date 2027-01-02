import { fetchJSON } from './client';

/** Stacks the server makes of an object's sub-frames (server/routes/libraryStacks.ts). Codes are worded in `observations.json` under `stacking`. */

export type StackRejection = 'auto' | 'strict' | 'none';
export type CalibrationMatch = 'matched' | 'partial' | 'missing' | 'notNeeded';
export type StackCalibration = Record<'dark' | 'flat' | 'bias', CalibrationMatch>;
export type StackStage = 'preparing' | 'masters' | 'stars' | 'aligning' | 'stacking' | 'saving';
export type StackErrorCode = 'invalidFits' | 'unsupported' | 'tooFewFrames' | 'frameGone' | 'frameChanged' | 'noSpace' | 'libraryUnreachable' | 'objectGone' | 'writeFailed' | 'internal';
export type LeftOutReason = 'unreadable' | 'unsupported' | 'size' | 'pattern' | 'fewStars' | 'notAligned' | 'smallOverlap' | 'dim' | 'brightSky';
export type CalibrationWarning = 'darkSize' | 'flatSize' | 'flatUnusable' | 'calibrationUnreadable';

/** Fewer usable frames than this make no stack. The server holds to it too. */
export const MIN_STACK_FRAMES = 5;

/** What tells one stack of an object from another. */
export interface StackIdentity { filter: string | null; rigLabel: string | null; panel: string | null }

export interface PlannedStack extends StackIdentity {
  id: string;
  gain: number | null;
  /** Distinct gains in the stack, sorted. More than one when gains were combined. */
  gains: (number | null)[];
  combineGains: boolean;
  binning: number | null;
  exposures: { seconds: number | null; frames: number }[];
  nights: string[];
  /** Kept frames. */
  totalFrames: number;
  /** Rejected frames too. */
  shotFrames: number;
  exposureSec: number;
  calibration: StackCalibration;
  bytesNeeded: number;
}

export interface StackPlan { stacks: PlannedStack[]; unmeasured: number; bytesFree: number | null }

export interface StackReport {
  framesUsed: number;
  framesTotal: number;
  exposureSec: number;
  leftOut: { name: string; reason: LeftOutReason }[];
  calibration: StackCalibration;
  warnings: CalibrationWarning[];
  coverage: { x: number; y: number; width: number; height: number } | null;
  reference: string;
  fwhmPx: number | null;
  solved: boolean;
  width: number;
  height: number;
  seconds: number;
}

export interface StackRun extends StackIdentity {
  id: string;
  objectId: string;
  /** The planned stack this was made from. */
  specId: string;
  nights: string[];
  rejection: StackRejection;
  combineGains: boolean;
  state: 'queued' | 'running' | 'done' | 'failed' | 'canceled' | 'interrupted';
  stage: StackStage | null;
  done: number;
  total: number;
  /** `frames` comes with `tooFewFrames`, on runs made since it was added. */
  error: { code: StackErrorCode; detail: string | null; frames?: { usable: number; unreadable: number; total: number } } | null;
  report: StackReport | null;
  processedId: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

const objectStacks = (objectId: string) => `/library/objects/${encodeURIComponent(objectId)}/stacks`;

export const getStackPlan = (objectId: string, dates: string[], combineGains = false) =>
  fetchJSON<StackPlan>(`${objectStacks(objectId)}/plan`, { method: 'POST', body: JSON.stringify({ dates, combineGains }) });
export const startStacks = async (objectId: string, dates: string[], stackIds: string[], rejection: StackRejection, combineGains = false): Promise<StackRun[]> =>
  (await fetchJSON<{ runs: StackRun[] }>(objectStacks(objectId), { method: 'POST', body: JSON.stringify({ dates, stackIds, rejection, combineGains }) })).runs;
/** Newest first. */
export const listStacks = async (objectId: string): Promise<StackRun[]> =>
  (await fetchJSON<{ runs: StackRun[] }>(`/library/stacks?objectId=${encodeURIComponent(objectId)}`)).runs;
export const cancelStack = (runId: string) => fetchJSON<StackRun>(`/library/stacks/${encodeURIComponent(runId)}/cancel`, { method: 'POST' });
