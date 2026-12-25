/**
 * Planned blocks → a DWARF on-device shooting schedule, with every check that
 * can be made without talking to the telescope.
 *
 * Pure: no database, no network, `now` passed in. The service (service.ts)
 * feeds it the blocks, the profile and the site, and only sends a schedule that
 * came back with no errors.
 *
 * Field layout of the task and schedule `params` JSON follows the DwarfLab spec
 * as implemented by stevejcl/dwarf_python_api (`_build_shooting_task_msg`,
 * `perform_sync_shooting_schedule`), key order included.
 */
import crypto from 'crypto';
import { altAz } from '../astroCalc.js';
import type { PlannedSession } from '../plannedSessions.js';
import { telescopeTargetName } from '../telescopeTargetName.js';
import {
  type DwarfModel, type DwarfExposure, type DwarfFilter, exposureFor, gainIsValid, filterFor,
} from './models.js';
import { ScheduleState, type ShootingScheduleMsg, type ShootingTaskMsg } from './messages.js';

export type IssueCode =
  // errors
  | 'no-blocks' | 'site-no-coords' | 'missing-exposure' | 'invalid-exposure' | 'missing-gain'
  | 'invalid-gain' | 'unknown-filter' | 'too-short' | 'overlap' | 'in-past' | 'too-far-ahead'
  // warnings
  | 'filter-guessed' | 'trimmed' | 'skipped' | 'low-altitude' | 'mosaic-ignored' | 'already-started';

export interface Issue {
  code: IssueCode;
  blockId?: number;
  objectName?: string;
  /** Values for the message (allowed exposures, minutes trimmed, …). */
  data?: Record<string, unknown>;
}

export interface BuiltTask {
  blockId: number;
  objectId: string;
  objectName: string;
  startSec: number;
  endSec: number;
  exposure: DwarfExposure;
  gain: number;
  /** The most frames that fit in the block (framesThatFit). */
  count: number;
  /** The built-in filter set for the task; null on a model with none. */
  filter: DwarfFilter | null;
  /** The `params` JSON sent for this task. */
  params: string;
  /** Hash of `params`, stored on the block to tell later edits apart. */
  hash: string;
}

/**
 * The most frames that fit between two times. The DWARF ignores the count it is
 * sent and shoots until the block ends (field-observed, DWARF 3 V1.5.5.1: 5 asked,
 * 34 announced). It shoots fewer than this, since calibrating, slewing and
 * preparing come out of the block: about 3 minutes before the first frame.
 */
export function framesThatFit(startSec: number, endSec: number, exposureSec: number): number {
  return Math.max(1, Math.floor((endSec - startSec) / exposureSec));
}

export interface SiteInput {
  name: string;
  latitude: number | null;
  longitude: number | null;
  minAlt: number;
}

export interface BuildInput {
  /** Observing night, YYYY-MM-DD, used for the schedule id and name. */
  night: string;
  /** The telescope profile receiving the schedule. Only blocks assigned to it,
   *  or to no telescope, go into the schedule. */
  profileId: string;
  model: DwarfModel;
  site: SiteInput;
  blocks: PlannedSession[];
  /** Epoch milliseconds. */
  now: number;
  /** 1 = autofocus when the schedule starts. */
  focusMode?: 0 | 1;
}

export interface BuildResult {
  scheduleId: string;
  scheduleName: string;
  startSec: number | null;
  endSec: number | null;
  tasks: BuiltTask[];
  errors: Issue[];
  warnings: Issue[];
  /** The schedule `params` JSON. */
  params: string;
}

/** The device refuses (-16308) a schedule whose first task starts more than
 *  about 12 h after its clock; later tasks may start beyond that. Measured on a
 *  DWARF 3 (V1.5.5.1, 2026-11-25): a start 11 h 57 min ahead was accepted,
 *  11 h 59 min refused, one with a second task 14 h ahead accepted. A few
 *  minutes are kept as margin for the device's clock. */
export const START_AHEAD_MAX_SEC = 12 * 3600 - 5 * 60;
const ALT_SAMPLE_SEC = 600;

const floorMinute = (sec: number) => sec - (sec % 60);
const ceilMinute = (sec: number) => (sec % 60 === 0 ? sec : sec - (sec % 60) + 60);

/** Stable per night and telescope, so sending again updates the same schedule. */
export function scheduleIdFor(night: string, profileId: string): string {
  const short = crypto.createHash('sha1').update(profileId).digest('hex').slice(0, 8);
  return `nebulis_${night.replace(/-/g, '')}_${short}.Nebulis`;
}

function hasMosaic(framingSetup: string | null): boolean {
  if (!framingSetup) return false;
  try {
    const f = JSON.parse(framingSetup) as { cols?: unknown; rows?: unknown };
    return typeof f.cols === 'number' && typeof f.rows === 'number' && f.cols * f.rows > 1;
  } catch {
    return false;
  }
}

function minAltitude(block: PlannedSession, site: SiteInput, startSec: number, endSec: number): number | null {
  if (site.latitude === null || site.longitude === null) return null;
  let min = Infinity;
  for (let t = startSec; t <= endSec; t += ALT_SAMPLE_SEC) {
    min = Math.min(min, altAz(block.ra, block.dec, site.latitude, site.longitude, new Date(t * 1000)).alt);
  }
  min = Math.min(min, altAz(block.ra, block.dec, site.latitude, site.longitude, new Date(endSec * 1000)).alt);
  return Number.isFinite(min) ? Math.round(min * 10) / 10 : null;
}

export function buildSchedule(input: BuildInput): BuildResult {
  const { model, site, now } = input;
  const nowSec = Math.floor(now / 1000);
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const tasks: BuiltTask[] = [];
  const scheduleId = scheduleIdFor(input.night, input.profileId);

  if (site.latitude === null || site.longitude === null) errors.push({ code: 'site-no-coords' });

  // A block planned for another telescope is left out: sending would take it over.
  const blocks = input.blocks
    .filter(b => !b.telescopeId || b.telescopeId === input.profileId)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  for (const block of blocks) {
    const who = { blockId: block.id, objectName: block.objectName };
    if (block.skipped) {
      warnings.push({ ...who, code: 'skipped' });
      continue;
    }

    const rawStart = Math.floor(Date.parse(block.startTime) / 1000);
    const rawEnd = Math.floor(Date.parse(block.endTime) / 1000);
    const startSec = ceilMinute(rawStart);
    const endSec = floorMinute(rawEnd);
    let ok = true;

    if (endSec - startSec < 60) {
      errors.push({ ...who, code: 'too-short' });
      ok = false;
    } else if (startSec !== rawStart || endSec !== rawEnd) {
      warnings.push({ ...who, code: 'trimmed', data: { startCutSec: startSec - rawStart, endCutSec: rawEnd - endSec } });
    }
    if (endSec <= nowSec) {
      errors.push({ ...who, code: 'in-past' });
      ok = false;
    } else if (startSec <= nowSec) {
      warnings.push({ ...who, code: 'already-started' });
    }

    let exposure: DwarfExposure | null = null;
    if (block.exposureSec === null || block.exposureSec === undefined) {
      errors.push({ ...who, code: 'missing-exposure' });
      ok = false;
    } else {
      exposure = exposureFor(model, block.exposureSec);
      if (!exposure) {
        errors.push({ ...who, code: 'invalid-exposure', data: { value: block.exposureSec, allowed: model.exposures.map(e => e.sec) } });
        ok = false;
      }
    }

    if (block.gain === null || block.gain === undefined) {
      errors.push({ ...who, code: 'missing-gain' });
      ok = false;
    } else if (!gainIsValid(model, block.gain)) {
      errors.push({ ...who, code: 'invalid-gain', data: { value: block.gain, min: model.gainMin, max: model.gainMax, step: model.gainStep } });
      ok = false;
    }

    const pick = filterFor(model, block.filter, block.filterBand);
    let filter: DwarfFilter | null = null;
    if ('error' in pick) {
      errors.push({ ...who, code: 'unknown-filter', data: { value: pick.given, allowed: model.filters.map(f => f.label) } });
      ok = false;
    } else {
      filter = pick.filter;
      if (pick.guessed && filter) warnings.push({ ...who, code: 'filter-guessed', data: { filter: filter.label } });
    }

    if (hasMosaic(block.framingSetup)) warnings.push({ ...who, code: 'mosaic-ignored' });

    const lowest = minAltitude(block, site, startSec, endSec);
    if (lowest !== null && lowest < site.minAlt) {
      warnings.push({ ...who, code: 'low-altitude', data: { minAlt: lowest, siteMinAlt: site.minAlt } });
    }

    if (!ok || !exposure || block.gain === null) continue;

    const count = framesThatFit(startSec, endSec, exposure.sec);
    const params = JSON.stringify({
      name: telescopeTargetName(block.objectName),
      wellknownName: block.objectId || block.objectName,
      ra: block.ra,
      dec: block.dec,
      startTime: startSec,
      endTime: endSec,
      shutterIndex: exposure.index,
      shutterName: exposure.name,
      gainIndex: block.gain,
      gainName: String(block.gain),
      count,
      stacked: 0,
      // A model with no built-in filter (DWARF II) gets position 0 and no name.
      filterModeIndex: filter?.index ?? 0,
      filterModeName: filter?.name ?? '',
      isMosaicMode: false,
      horizontalScale: 100,
      verticalScale: 100,
      rotation: -1,
      atlasSortTypeValue: 0,
      cometQueryName: '',
    });
    tasks.push({
      blockId: block.id,
      objectId: block.objectId,
      objectName: block.objectName,
      startSec, endSec, exposure, gain: block.gain, count, filter, params,
      hash: crypto.createHash('sha256').update(`${scheduleId}\n${params}`).digest('hex').slice(0, 16),
    });
  }

  // The device cannot shoot two tasks at once.
  for (let i = 1; i < tasks.length; i++) {
    const prev = tasks[i - 1];
    const cur = tasks[i];
    if (cur.startSec < prev.endSec) {
      errors.push({ blockId: cur.blockId, objectName: cur.objectName, code: 'overlap', data: { otherBlockId: prev.blockId, otherName: prev.objectName } });
    }
  }

  // Too early to send: the device would refuse it (see START_AHEAD_MAX_SEC).
  const first = tasks.length ? tasks.reduce((a, b) => (b.startSec < a.startSec ? b : a)) : null;
  if (first && first.startSec - nowSec > START_AHEAD_MAX_SEC) {
    errors.push({
      blockId: first.blockId,
      objectName: first.objectName,
      code: 'too-far-ahead',
      data: { sendFrom: new Date((first.startSec - START_AHEAD_MAX_SEC) * 1000).toISOString() },
    });
  }

  if (blocks.length === 0 || (tasks.length === 0 && errors.length === 0)) errors.push({ code: 'no-blocks' });

  const params = JSON.stringify({
    longitude: site.longitude,
    latitude: site.latitude,
    cityName: site.name,
    focusMode: input.focusMode ?? 0,
    calibrationMode: 0,
  });

  return {
    scheduleId,
    scheduleName: `Nebulis ${input.night}`,
    startSec: tasks.length ? Math.min(...tasks.map(t => t.startSec)) : null,
    endSec: tasks.length ? Math.max(...tasks.map(t => t.endSec)) : null,
    tasks,
    errors,
    warnings,
    params,
  };
}

/** A schedule task id, unique across schedules: the schedule id without its
 *  suffix, then the block. */
export function taskIdFor(scheduleId: string, blockId: number): string {
  return `${scheduleId.replace(/\.Nebulis$/, '')}_b${blockId}`;
}

/** The wire message for a built schedule. Call only when `errors` is empty. */
export function toScheduleMsg(built: BuildResult, deviceId: number, nowSec: number): ShootingScheduleMsg {
  if (built.startSec === null || built.endSec === null) throw new Error('schedule has no tasks');
  const tasks: ShootingTaskMsg[] = built.tasks.map(t => ({
    scheduleId: built.scheduleId,
    params: t.params,
    // One id per task. The device does not assign them: it stores what it is
    // sent, so empty ids (as dwarf_python_api sends them) collide from the
    // second task on and the sync fails with -1 after storing the first one
    // (field-tested, DWARF 3 V1.5.5.1). Stable per block, so re-sending after
    // the stored copy is deleted reuses the same ids.
    scheduleTaskId: taskIdFor(built.scheduleId, t.blockId),
    paramMode: 0,
    paramVersion: 1,
    createFrom: 2, // manual entry
  }));
  return {
    scheduleId: built.scheduleId,
    scheduleName: built.scheduleName,
    deviceId,
    startTime: built.startSec,
    endTime: built.endSec,
    createdTime: nowSec,
    updatedTime: nowSec,
    state: ScheduleState.PENDING_SHOOT,
    lock: 0,
    password: '',
    shootingTasks: tasks,
    paramMode: 0,
    paramVersion: 1,
    params: built.params,
    scheduleTime: nowSec,
  };
}
