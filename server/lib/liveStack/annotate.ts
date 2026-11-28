/**
 * Annotate the live picture: which catalog objects are in the stack the telescope is showing, and where.
 *
 * The picture on show is plate solved with ASTAP, the same solver the image viewer uses, on the picture itself: the current frame is
 * rendered, solved in the background (once per target, again every few minutes because an alt-az field turns), and the solution places
 * the rings (`solved`). Until that lands, or when the solver is not installed or finds nothing, the telescope's own report places them:
 * where it looked, how wide the field is and how it was turned, or failing that the mount's pointing and the telescope's known field.
 * That is an estimate (`approximate`).
 *
 * The turn angle's sign in the estimate is the telescope's, read as FITS CROTA2. It has not been checked against a live frame.
 */
import { annotateFrame } from '../annotate/catalogQuery.js';
import { getSolverStatus, solve as runSolve, SolveFailedError } from '../annotate/astap.js';
import { approximateWcs, scaleWcs, type Wcs } from '../annotate/wcs.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { log } from '../logger.js';
import { KIND_FOV_DEG } from '../companionGeometry.js';
import { isTelescopeKind } from '../types/telescopeKind.js';
import type { AnnotationResult, SolveJobState, UnavailableReason } from '../annotate/annotateService.js';
import type { ScopeTelemetry } from '../seestar/telemetry.js';

/** A solve from this far away from where the mount points now is from an earlier target. */
const SAME_FIELD_DEG = 0.5;

const toRad = (deg: number): number => (deg * Math.PI) / 180;

function separationDeg(ra1Deg: number, dec1Deg: number, ra2Deg: number, dec2Deg: number): number {
  const d = Math.sin(toRad(dec1Deg)) * Math.sin(toRad(dec2Deg)) + Math.cos(toRad(dec1Deg)) * Math.cos(toRad(dec2Deg)) * Math.cos(toRad(ra1Deg - ra2Deg));
  return (Math.acos(Math.min(1, Math.max(-1, d))) * 180) / Math.PI;
}

export interface LivePicture { width: number; height: number }

// ─── The background plate solve ─────────────────────────────────────────────

/** An alt-az field turns as the sky does, so a solution is renewed this often while the picture is watched. */
const RESOLVE_AFTER_MS = 5 * 60_000;
/** A solve that found nothing is tried again after this: the stack has more stars by then. */
const RETRY_AFTER_FAILURE_MS = 60_000;

interface LiveSolve {
  wcs: Wcs | null;
  /** Where the solved field was centered, to tell when the telescope has moved to another target. */
  center: { raDeg: number; decDeg: number } | null;
  solvedAt: number;
  job: SolveJobState;
  failedAt: number;
}

const solves = new Map<string, LiveSolve>();

export function resetLiveSolvesForTests(): void { solves.clear(); }

export interface SolveContext {
  /** Where the frame is centered now, from the telescope, degrees. */
  center: { raDeg: number; decDeg: number } | null;
  longSideDeg: number | null;
  picture: LivePicture | null;
  /** The picture to solve, as a JPEG. Asked for only when a solve starts. */
  jpeg: () => Promise<Buffer | null>;
  now?: number;
}

/**
 * The solution the picture has right now, and what the solver is doing. Starts a background solve when one is due and returns at once;
 * the next call has the answer. A solution is dropped when the telescope has moved to another target.
 */
export function liveSolveState(key: string, ctx: SolveContext): { wcs: Wcs | null; solve: SolveJobState } {
  const now = ctx.now ?? Date.now();
  const entry = solves.get(key) ?? { wcs: null, center: null, solvedAt: 0, job: { state: 'idle' as const, message: null }, failedAt: 0 };
  solves.set(key, entry);

  if (entry.wcs && entry.center && ctx.center && separationDeg(entry.center.raDeg, entry.center.decDeg, ctx.center.raDeg, ctx.center.decDeg) > SAME_FIELD_DEG) {
    entry.wcs = null;
    entry.center = null;
    entry.job = { state: 'idle', message: null };
  }

  const picture = ctx.picture;
  const due = picture !== null && entry.job.state !== 'running'
    && (entry.wcs ? now - entry.solvedAt > RESOLVE_AFTER_MS : entry.job.state !== 'failed' || now - entry.failedAt > RETRY_AFTER_FAILURE_MS);
  if (due && getSolverStatus().ready) {
    entry.job = { state: 'running', message: null };
    void (async () => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-livesolve-'));
      try {
        const jpeg = await ctx.jpeg();
        if (!jpeg) throw new SolveFailedError('The telescope has not sent a picture yet.', 'error');
        const file = path.join(work, 'live.jpg');
        fs.writeFileSync(file, jpeg);
        const hint = ctx.center ? { raDeg: ctx.center.raDeg, decDeg: ctx.center.decDeg, longSideDeg: ctx.longSideDeg ?? undefined } : { longSideDeg: ctx.longSideDeg ?? undefined };
        const wcs = scaleWcs(await runSolve({ kind: 'image', abs: file }, hint), picture.width, picture.height);
        if (!wcs) throw new SolveFailedError('The solution does not fit the picture.', 'error');
        entry.wcs = wcs;
        entry.center = ctx.center;
        entry.solvedAt = Date.now();
        entry.job = { state: 'idle', message: null };
        log.info(`[live-solve] solved ${key}`);
      } catch (err) {
        entry.failedAt = Date.now();
        entry.job = { state: 'failed', message: err instanceof Error ? err.message : String(err) };
      } finally {
        fs.rmSync(work, { recursive: true, force: true });
      }
    })();
  }
  return { wcs: entry.wcs, solve: entry.job };
}

/** A north-up estimate turned by `angleDeg`, using the FITS CROTA2 form of the CD matrix. */
export function turnedWcs(base: Wcs, angleDeg: number): Wcs {
  const scale = Math.abs(base.cd.cd22);
  const a = toRad(angleDeg);
  return { ...base, cd: { cd11: -scale * Math.cos(a), cd12: -scale * Math.sin(a), cd21: -scale * Math.sin(a), cd22: scale * Math.cos(a) } };
}

export function annotateLivePicture(
  telemetry: ScopeTelemetry | null,
  picture: LivePicture | null,
  opts: { kind: string; targetId: string | null; camera: 'main' | 'wide' | 'view' },
  solution: { wcs: Wcs | null; solve: SolveJobState } = { wcs: null, solve: { state: 'idle', message: null } },
): AnnotationResult {
  const solver = getSolverStatus();
  const idle = solution.solve;
  const empty = (reason: UnavailableReason, p: LivePicture | null = picture): AnnotationResult => ({
    quality: 'unavailable', reason, imageWidth: p?.width ?? 0, imageHeight: p?.height ?? 0, pixelScaleArcsec: null, annotations: [], solver, solve: idle,
  });
  // The wide camera has a different, unknown field.
  if (opts.camera === 'wide') return empty('unknown-field');
  if (!picture || picture.width <= 0 || picture.height <= 0) return empty('no-position');

  if (solution.wcs) {
    const annotations = annotateFrame(solution.wcs, { targetId: opts.targetId });
    const det = Math.abs(solution.wcs.cd.cd11 * solution.wcs.cd.cd22 - solution.wcs.cd.cd12 * solution.wcs.cd.cd21);
    return {
      quality: 'solved', reason: null, imageWidth: picture.width, imageHeight: picture.height,
      pixelScaleArcsec: Math.sqrt(det) * 3600, annotations, solver, solve: solution.solve,
    };
  }

  const pointing = telemetry?.pointing;
  const solve = telemetry?.solve;
  const pointedRa = pointing?.raHours != null ? pointing.raHours * 15 : null;
  const pointedDec = pointing?.decDeg ?? null;
  const solvedRa = solve?.raHours != null ? solve.raHours * 15 : null;
  const solvedDec = solve?.decDeg ?? null;

  const solveIsHere = solvedRa !== null && solvedDec !== null
    && (pointedRa === null || pointedDec === null || separationDeg(solvedRa, solvedDec, pointedRa, pointedDec) <= SAME_FIELD_DEG);
  const raDeg = solveIsHere ? solvedRa : pointedRa;
  const decDeg = solveIsHere ? solvedDec : pointedDec;
  if (raDeg === null || decDeg === null) return empty('no-position');

  const kindFov = isTelescopeKind(opts.kind) ? KIND_FOV_DEG[opts.kind] : undefined;
  const longSideDeg = (solveIsHere ? solve?.fovLongDeg : null) ?? (kindFov ? Math.max(kindFov.widthDeg, kindFov.heightDeg) : null);
  if (!longSideDeg) return empty('unknown-field');

  let wcs = approximateWcs({ raDeg, decDeg, width: picture.width, height: picture.height, longSideDeg });
  if (solveIsHere && solve?.angleDeg != null) wcs = turnedWcs(wcs, solve.angleDeg);

  const annotations = annotateFrame(wcs, { targetId: opts.targetId });
  const det = Math.abs(wcs.cd.cd11 * wcs.cd.cd22 - wcs.cd.cd12 * wcs.cd.cd21);
  return {
    quality: 'approximate', reason: null, imageWidth: picture.width, imageHeight: picture.height,
    pixelScaleArcsec: Math.sqrt(det) * 3600, annotations, solver, solve: idle,
  };
}

/** Where the telescope says the frame is centered (its solve when it is for this field, else the mount), and how wide the field is. */
export function liveFieldOf(telemetry: ScopeTelemetry | null, kind: string): { center: { raDeg: number; decDeg: number } | null; longSideDeg: number | null } {
  const pointing = telemetry?.pointing;
  const raDeg = pointing?.raHours != null ? pointing.raHours * 15 : null;
  const decDeg = pointing?.decDeg ?? null;
  const kindFov = isTelescopeKind(kind) ? KIND_FOV_DEG[kind] : undefined;
  return {
    center: raDeg !== null && decDeg !== null ? { raDeg, decDeg } : null,
    longSideDeg: kindFov ? Math.max(kindFov.widthDeg, kindFov.heightDeg) : telemetry?.solve?.fovLongDeg ?? null,
  };
}
