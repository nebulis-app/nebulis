/** The record of every stack: what was asked for, how it ended, and what went into it. */
import crypto from 'crypto';
import db from '../db.js';
import type { LeftOutReason, StackSettings, StackStage } from './engine.js';
import type { CalibrationWarning } from './masters.js';
import type { StackSpec } from './stackPlan.js';
import type { Star } from './stars.js';
import type { FrameCounts, Rect, StackErrorCode } from './types.js';

/** `interrupted`: the server stopped while it was waiting or running. */
export type StackState = 'queued' | 'running' | 'done' | 'failed' | 'canceled' | 'interrupted';

export interface StackReport {
  framesUsed: number;
  framesTotal: number;
  exposureSec: number;
  leftOut: { name: string; reason: LeftOutReason }[];
  calibration: StackSpec['calibration'];
  warnings: CalibrationWarning[];
  /** The area at least 90% of the frames reach. */
  coverage: Rect | null;
  /** The frame the others were lined up with. */
  reference: string;
  stars: Star[];
  fwhmPx: number | null;
  solved: boolean;
  width: number;
  height: number;
  seconds: number;
}

export interface StackRun {
  id: string;
  objectId: string;
  specId: string;
  nights: string[];
  filter: string | null;
  panel: string | null;
  rigLabel: string | null;
  rejection: StackSettings['rejection'];
  /** Whether frames of different gains were put in this stack. */
  combineGains: boolean;
  state: StackState;
  stage: StackStage | null;
  done: number;
  total: number;
  /** `detail` is a file name, a system code or a count, never a path; the client words the code. */
  error: { code: StackErrorCode; detail: string | null; frames?: FrameCounts } | null;
  report: StackReport | null;
  processedId: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

type Progress = Pick<StackRun, 'stage' | 'done' | 'total'>;
type Row = Omit<StackRun, keyof Progress | 'nights' | 'error' | 'report' | 'combineGains'> & {
  combineGains: number;
  nights: string;
  error: string | null;
  report: string | null;
};

const IDLE: Progress = { stage: null, done: 0, total: 0 };
/** Progress is only worth something while the server that makes it is up, so it is not written to the database. */
const progress = new Map<string, Progress>();

const stmts = {
  insert: db.prepare(`INSERT INTO stackRuns (id, objectId, specId, nights, filter, panel, rigLabel, rejection, combineGains, state, createdAt)
    VALUES (@id, @objectId, @specId, @nights, @filter, @panel, @rigLabel, @rejection, @combineGains, 'queued', @createdAt)`),
  get: db.prepare<[string], Row>('SELECT * FROM stackRuns WHERE id = ?'),
  list: db.prepare<[], Row>('SELECT * FROM stackRuns ORDER BY createdAt DESC, rowid DESC LIMIT 50'),
  listForObject: db.prepare<[string], Row>('SELECT * FROM stackRuns WHERE objectId = ? ORDER BY createdAt DESC, rowid DESC LIMIT 50'),
  active: db.prepare<[string, string, string], Row>("SELECT * FROM stackRuns WHERE objectId = ? AND specId = ? AND nights = ? AND state IN ('queued', 'running')"),
  start: db.prepare("UPDATE stackRuns SET state = 'running', startedAt = ? WHERE id = ? AND state = 'queued'"),
  // Only a run that is still open can end, so a cancel is never overwritten by the job noticing it.
  finish: db.prepare(`UPDATE stackRuns SET state = ?, error = ?, report = ?, processedId = ?, finishedAt = ?
    WHERE id = ? AND state IN ('queued', 'running')`),
  interrupt: db.prepare("UPDATE stackRuns SET state = 'interrupted', finishedAt = ? WHERE state IN ('queued', 'running')"),
};

const toRun = (row: Row): StackRun => ({
  ...row,
  ...(row.state === 'running' ? progress.get(row.id) ?? IDLE : IDLE),
  // Written by this module only.
  combineGains: row.combineGains === 1,
  nights: JSON.parse(row.nights) as string[],
  error: row.error ? JSON.parse(row.error) as StackRun['error'] : null,
  report: row.report ? JSON.parse(row.report) as StackReport : null,
});

export function insertRun(objectId: string, spec: StackSpec, rejection: StackSettings['rejection']): StackRun {
  const id = crypto.randomUUID();
  stmts.insert.run({
    id, objectId, specId: spec.id, nights: JSON.stringify(spec.nights), filter: spec.filter, panel: spec.panel, rigLabel: spec.rigLabel,
    rejection, combineGains: spec.combineGains ? 1 : 0, createdAt: new Date().toISOString(),
  });
  return getStack(id)!;
}

/** A run of the same stack and nights that has not ended. */
export function activeRun(objectId: string, spec: StackSpec): StackRun | null {
  const row = stmts.active.get(objectId, spec.id, JSON.stringify(spec.nights));
  return row ? toRun(row) : null;
}

export function getStack(id: string): StackRun | null {
  const row = stmts.get.get(id);
  return row ? toRun(row) : null;
}

/** Newest first, at most 50. */
export function listStacks(objectId?: string): StackRun[] {
  return (objectId === undefined ? stmts.list.all() : stmts.listForObject.all(objectId)).map(toRun);
}

/** False when the run was canceled or deleted while it waited. */
export const markRunning = (id: string): boolean => stmts.start.run(new Date().toISOString(), id).changes > 0;

export function setProgress(id: string, stage: StackStage, done: number, total: number): void {
  progress.set(id, { stage, done, total });
}

/** Once a run's job has let go of it. A canceled one can still report for a moment. */
export const clearProgress = (id: string): void => { progress.delete(id); };

export function finishRun(id: string, state: StackState, ended: Partial<Pick<StackRun, 'error' | 'report' | 'processedId'>> = {}): void {
  stmts.finish.run(state, ended.error ? JSON.stringify(ended.error) : null, ended.report ? JSON.stringify(ended.report) : null, ended.processedId ?? null, new Date().toISOString(), id);
}

export const markInterrupted = (): number => stmts.interrupt.run(new Date().toISOString()).changes;
