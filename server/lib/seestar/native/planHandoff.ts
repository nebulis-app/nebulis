/**
 * "Telescope plan": hand the night's plan to the telescope, which then runs it by itself (it keeps going if this server or the network
 * drops). The other method, Nebulis's own runner, drives the telescope one target at a time and offers pause and skip.
 *
 * The plan is the planner's blocks as the firmware wants them: a name, the telescope's local date, and for each target its position,
 * a start in minutes after local midnight and a length in minutes. A block that starts after midnight gets a start past 1440, which the
 * telescope accepts as running into the next day.
 */
import { localParts, zonedDateTimeToUtc } from '../../timezone.js';
import type { ScopeLink } from '../scopeLink.js';
import type { PlanRunBlock } from '../controlTypes.js';
import { readAppState, sendPlan, stopPlan, type PlanMosaic, type PlanOptions, type PlanTarget } from './commands.js';
import { telescopeTargetName } from '../../telescopeTargetName.js';

export interface FirmwarePlan {
  name: string;
  /** The telescope's local date, yyyy.MM.dd. */
  date: string;
  targets: PlanTarget[];
}

const two = (n: number): string => String(n).padStart(2, '0');

/**
 * The id the firmware wants for each target, steady for the same planner session. A plan the telescope's own app made carries ten digit
 * ids (it uses a Unix time in seconds), so these are ten digits too.
 */
export const targetIdFor = (sessionId: number): number => 1_000_000_000 + (Math.abs(Math.trunc(sessionId)) % 1_000_000_000);

/** The firmware plan for these blocks, with times read on the observing site's clock. Blocks are in time order, as `blocksFromSessions` gives them. */
/** The native mosaic saved in a session's framing, or null. Only an explicit scale above 1.0 counts: an ordinary framed
 *  plan is sent as one frame. */
export function nativeMosaicFor(framingSetup: string | null | undefined): PlanMosaic | null {
  if (!framingSetup) return null;
  try {
    const parsed: unknown = JSON.parse(framingSetup);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const setup = parsed as { nativeScale?: unknown; rotationDeg?: unknown };
    if (typeof setup.nativeScale !== 'number' || !Number.isFinite(setup.nativeScale)) return null;
    // The telescope takes 1.0 to 2.0 in steps of 0.1; 1.0 is a single frame.
    const scale = Math.round(Math.min(2, setup.nativeScale) * 10) / 10;
    if (scale <= 1) return null;
    return {
      scale,
      angle: typeof setup.rotationDeg === 'number' ? setup.rotationDeg : 0,
      starMapAngle: 0,
    };
  } catch {
    return null;
  }
}

export function buildFirmwarePlan(blocks: PlanRunBlock[], timeZone: string, name = 'Nebulis plan', lightPollutionFilter = false): FirmwarePlan {
  if (blocks.length === 0) return { name, date: '', targets: [] };
  const first = localParts(new Date(blocks[0].startMs), timeZone);
  // Minutes from the local midnight that starts the plan's date: the first block's clock time, then each later block by how long after it starts.
  const firstMinute = first.hour * 60 + first.minute;
  const targets = blocks.map(block => {
    const startMinute = firstMinute + Math.round((block.startMs - blocks[0].startMs) / 60_000);
    const target: PlanTarget = {
      targetId: block.targetId ?? targetIdFor(block.sessionId),
      name: telescopeTargetName(block.objectName),
      raHours: block.raHours,
      decDegrees: block.decDeg,
      // The caller can force the filter on for the whole plan; otherwise each block's own answer from `wantsLightPollutionFilter` (planBlocks.ts) decides,
      // so the rule lives in one place on the server and the apps never keep a copy.
      lightPollutionFilter: lightPollutionFilter || block.lightPollutionFilter,
      startMinute,
      durationMinutes: Math.max(1, Math.round((block.endMs - block.startMs) / 60_000)),
    };
    const mosaic = nativeMosaicFor(block.framingSetup);
    if (mosaic !== null) target.mosaic = mosaic;
    return target;
  });
  return { name, date: `${first.year}.${two(first.month)}.${two(first.day)}`, targets };
}

export const sendFirmwarePlan = (link: ScopeLink, plan: FirmwarePlan, options?: PlanOptions): Promise<unknown> => sendPlan(link, plan.name, plan.date, plan.targets, options);

export const stopFirmwarePlan = (link: ScopeLink): Promise<unknown> => stopPlan(link);

export interface RunningPlan {
  state: string | null;
  /** The firmware's own copy of the plan, with each target's state, time spent and whether it was skipped. */
  plan: unknown;
}

/** What the telescope says it is running, or null when it has no plan going. Read from the app state's `ViewPlan` entry. */
export async function readRunningPlan(link: ScopeLink): Promise<RunningPlan | null> {
  const reply = await readAppState(link);
  const app = (reply.result ?? {}) as Record<string, unknown>;
  const entry = app.ViewPlan;
  if (entry === undefined || entry === null || typeof entry !== 'object') return null;
  const e = entry as Record<string, unknown>;
  return { state: typeof e.state === 'string' ? e.state : null, plan: e.plan ?? null };
}

/**
 * True when the plan the telescope holds is this exact plan: same date, same targets in the same order, each with the same start and
 * length. The telescope keeps its last plan after it finishes, so this also catches a plan that already ran. Options (focus, park) and
 * the name are not compared: sending the same targets again is the thing worth a warning.
 */
export function isSamePlan(held: unknown, plan: FirmwarePlan): boolean {
  if (typeof held !== 'object' || held === null) return false;
  const h = held as { update_time_seestar?: unknown; list?: unknown };
  const list = h.list;
  if (h.update_time_seestar !== plan.date || !Array.isArray(list) || list.length !== plan.targets.length) return false;
  return plan.targets.every((target, i) => {
    const item = list[i] as { target_id?: unknown; start_min?: unknown; duration_min?: unknown } | null;
    return item !== null && typeof item === 'object'
      && item.target_id === target.targetId && item.start_min === target.startMinute && item.duration_min === target.durationMinutes;
  });
}

/** A block with less than this long left is not worth sending again: a start takes a minute or two to aim and solve. */
const MIN_LEFT_MINUTES = 5;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * What is left of a plan the telescope holds, to send it again after the plan was stopped (a refocus): the block that is running and
 * the ones still to come, as they were planned. A block keeps its own start, even when that is already past, so it ends when it was
 * planned to end; the telescope starts a block whose time has come at once. Done, failed, skipped and all but ended blocks are left out.
 * Null when nothing is worth sending. Times are read on the plan's own date in [timeZone], so a plan running past midnight counts right.
 */
export function remainingPlan(held: unknown, nowMs: number, timeZone: string, minLeftMinutes = MIN_LEFT_MINUTES): { plan: FirmwarePlan; options: PlanOptions } | null {
  if (!isRecord(held) || !Array.isArray(held.list) || typeof held.update_time_seestar !== 'string') return null;
  const date = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(held.update_time_seestar);
  if (!date) return null;
  let midnightMs: number;
  try {
    midnightMs = zonedDateTimeToUtc(`${date[1]}-${date[2]}-${date[3]}`, { hour: 0 }, timeZone).getTime();
  } catch {
    return null;
  }
  const nowMinute = (nowMs - midnightMs) / 60_000;

  const targets: PlanTarget[] = [];
  for (const item of held.list) {
    if (!isRecord(item) || item.skip === true || item.state === 'complete' || item.state === 'fail') continue;
    const position = item.target_ra_dec;
    if (!finite(item.target_id) || !finite(item.start_min) || !finite(item.duration_min) || !Array.isArray(position) || !finite(position[0]) || !finite(position[1])) continue;
    if (item.start_min + item.duration_min - nowMinute < minLeftMinutes) continue;
    const name = typeof item.target_name === 'string' ? item.target_name : typeof item.alias_name === 'string' ? item.alias_name : '';
    const target: PlanTarget = {
      targetId: item.target_id,
      name,
      raHours: position[0],
      decDegrees: position[1],
      lightPollutionFilter: item.lp_filter === true,
      startMinute: item.start_min,
      durationMinutes: item.duration_min,
    };
    const mosaic = item.mosaic;
    if (isRecord(mosaic) && finite(mosaic.scale)) {
      target.mosaic = { scale: mosaic.scale, angle: finite(mosaic.angle) ? mosaic.angle : 0, starMapAngle: finite(mosaic.star_map_angle) ? mosaic.star_map_angle : 0 };
    }
    targets.push(target);
  }
  if (targets.length === 0) return null;
  return {
    plan: { name: typeof held.plan_name === 'string' ? held.plan_name : 'Nebulis plan', date: held.update_time_seestar, targets },
    options: { autofocusEachTarget: held.plan_target_af === true, goHomeWhenDone: held.viewplan_gohome === true },
  };
}
