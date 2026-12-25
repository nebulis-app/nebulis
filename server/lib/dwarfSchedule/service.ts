/**
 * Send a night of planned blocks to a DWARF as an on-device shooting schedule.
 *
 *   preview  → build + validate (build.ts), no network
 *   export   → preview, then: set the DWARF's clock, timezone and location from
 *              the active site (the schedule runs on the device's clock, and a
 *              wrong one is refused with -16301), then sync the schedule
 *              (16100), or replace (16105) on a confirmed time conflict
 *   list     → the schedules stored on the device (16102)
 *   delete   → remove one from the device (16108)
 *   load     → put one back into the planner as that night's blocks
 *
 * The protocol is unofficial (DwarfLab spec as implemented by
 * stevejcl/dwarf_python_api); see messages.ts.
 */
import * as PlannedSessions from '../plannedSessions.js';
import { getProfileById, getAllProfiles, type TelescopeProfile } from '../telescopes.js';
import { getTransportsForProfile } from '../telescopeTransports.js';
import { getActiveSite } from '../observingSites.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { log } from '../logger.js';
import { dwarfModelFor, gainsOf, type DwarfModel } from './models.js';
import { buildSchedule, framesThatFit, scheduleIdFor, toScheduleMsg, type BuildResult } from './build.js';
import { getCatalogEntry, findCatalogEntryByExactName } from '../catalogLookup.js';
import { resolveCanonicalId } from '../catalogAliases.js';
import { addDaysToDateKey, localDateKey, localParts, zonedDateTimeToUtc } from '../timezone.js';
import { DwarfClient, DwarfConnectionError, type WebSocketCtor } from './client.js';
import { holdDwarfStatus } from './liveStatus.js';
import {
  Cmd, Module, ScheduleErrorCode, ScheduleState, decodeCode, decodeGetAllReply, decodeIdCode, decodeReplaceReply,
  decodeSyncReply, encodeIdPassword, encodeScheduleRequest, encodeSetLocation, encodeSetTime,
  encodeSetTimezone, type ShootingScheduleMsg,
} from './messages.js';

export class DwarfExportError extends Error {
  constructor(
    readonly code: 'not-found' | 'not-dwarf' | 'no-host' | 'unreachable' | 'timeout' | 'occupied' | 'device-error' | 'previous-lost',
    message: string,
    readonly deviceCode?: number,
  ) {
    super(message);
    this.name = 'DwarfExportError';
  }
}

/** Test seam: the WebSocket constructor and clock. */
export interface ServiceDeps {
  WebSocketImpl?: WebSocketCtor;
  now?: () => number;
}

/** The device ids that worked, per profile, so later sends skip the wrong guess. */
const workingDeviceId = new Map<string, number>();

export interface DwarfTelescope {
  id: string;
  name: string;
  kind: string;
  modelLabel: string;
  host: string | null;
  exposures: number[];
  gainMin: number;
  gainMax: number;
  gainStep: number;
  /** Every gain the model accepts, for a drop-down. */
  gains: number[];
  /** Built-in filters (VIS / Astro / HO); empty for a model with none. */
  filters: string[];
  /** False for a model no schedule has been sent to yet. */
  fieldTested: boolean;
}

function hostFor(profile: TelescopeProfile): string | null {
  if (profile.hostname?.trim()) return profile.hostname.trim();
  const t = getTransportsForProfile(profile.id).find(tr => tr.hostname?.trim());
  return t ? t.hostname.trim() : null;
}

function describe(profile: TelescopeProfile, model: DwarfModel): DwarfTelescope {
  return {
    id: profile.id,
    name: profile.name,
    kind: profile.kind,
    modelLabel: model.label,
    host: hostFor(profile),
    exposures: model.exposures.map(e => e.sec),
    gainMin: model.gainMin,
    gainMax: model.gainMax,
    gainStep: model.gainStep,
    gains: gainsOf(model),
    filters: model.filters.map(f => f.label),
    fieldTested: model.fieldTested,
  };
}

/** Telescope profiles that can receive a schedule. */
export function listDwarfTelescopes(): DwarfTelescope[] {
  const out: DwarfTelescope[] = [];
  for (const p of getAllProfiles()) {
    if (p.archivedAt) continue;
    const model = dwarfModelFor(p.kind);
    if (model) out.push(describe(p, model));
  }
  return out;
}

function profileAndModel(telescopeId: string): { profile: TelescopeProfile; model: DwarfModel } {
  const profile = getProfileById(telescopeId);
  if (!profile) throw new DwarfExportError('not-found', 'Telescope not found');
  const model = dwarfModelFor(profile.kind);
  if (!model) throw new DwarfExportError('not-dwarf', `${profile.name} is not a DWARF that supports shooting schedules`);
  return { profile, model };
}

/** The model of a DWARF set up in Nebulis: its exposures, gains and filters bound the live controls. */
export function dwarfModelOf(telescopeId: string): DwarfModel {
  return profileAndModel(telescopeId).model;
}

/** The address of a DWARF set up in Nebulis, for its live video. Throws as the schedule calls do when it is not a DWARF or has none. */
export function dwarfHost(telescopeId: string): string {
  const { profile } = profileAndModel(telescopeId);
  const host = hostFor(profile);
  if (!host) throw new DwarfExportError('no-host', `${profile.name} has no IP address or hostname`);
  return host;
}

export interface PreviewInput {
  night: string;
  telescopeId: string;
  sessionIds: number[];
  /** For blocks with no exposure or gain of their own. Stored only once the schedule is on the telescope. */
  defaults?: { exposureSec?: number | null; gain?: number | null };
  focusMode?: 0 | 1;
}

export interface PreviewResult extends BuildResult {
  telescope: DwarfTelescope;
  siteName: string;
}

export function previewExport(input: PreviewInput, deps: ServiceDeps = {}): PreviewResult {
  const { profile, model } = profileAndModel(input.telescopeId);
  const site = getActiveSite();
  const blocks = input.sessionIds
    .map(id => PlannedSessions.getById(id))
    .filter((b): b is PlannedSessions.PlannedSession => b !== undefined)
    .map(b => ({
      ...b,
      // A block left over from a telescope that is gone is anyone's again.
      telescopeId: PlannedSessions.idsRunnableOn([b.id], profile.id).length ? null : b.telescopeId,
      exposureSec: b.exposureSec ?? input.defaults?.exposureSec ?? null,
      gain: b.gain ?? input.defaults?.gain ?? null,
    }));
  const built = buildSchedule({
    night: input.night,
    profileId: profile.id,
    model,
    site: { name: site.name, latitude: site.latitude, longitude: site.longitude, minAlt: site.minAlt },
    blocks,
    now: (deps.now ?? Date.now)(),
    focusMode: input.focusMode,
  });
  return { ...built, telescope: describe(profile, model), siteName: site.name };
}

/** UTC offset of `timeZone` at `at`, in hours, rounded to a quarter hour like the device's own client does. */
export function timezoneOffsetHours(timeZone: string, at: Date): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(at);
    const get = (t: string) => Number(parts.find(p => p.type === t)?.value);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return Math.round(((asUtc - at.getTime()) / 3_600_000) * 4) / 4;
  } catch {
    return 0;
  }
}

function connectionCode(err: DwarfConnectionError): 'timeout' | 'occupied' | 'unreachable' {
  return err.code === 'timeout' || err.code === 'occupied' ? err.code : 'unreachable';
}

async function withClient<T>(host: string, deps: ServiceDeps, fn: (c: DwarfClient) => Promise<T>): Promise<T> {
  // The live view's status connection steps aside, so the DWARF (one client at a time) takes this one.
  const release = holdDwarfStatus(host);
  try {
    return await withOwnClient(host, deps, fn);
  } finally {
    release();
  }
}

async function withOwnClient<T>(host: string, deps: ServiceDeps, fn: (c: DwarfClient) => Promise<T>): Promise<T> {
  let client: DwarfClient;
  try {
    client = await DwarfClient.connect(host, { WebSocketImpl: deps.WebSocketImpl });
  } catch (err) {
    if (err instanceof DwarfConnectionError) {
      throw new DwarfExportError(connectionCode(err), err.message);
    }
    throw err;
  }
  try {
    return await fn(client);
  } catch (err) {
    if (err instanceof DwarfConnectionError) {
      throw new DwarfExportError(connectionCode(err), err.message);
    }
    throw err;
  } finally {
    client.close();
  }
}

/** Set the device clock, timezone and location from the active site. Best-effort per step, logged. */
async function syncClockAndPlace(client: DwarfClient, nowMs: number): Promise<void> {
  const site = getActiveSite();
  const tz = activeSiteTimeZone();
  const steps: Array<[string, number, Buffer]> = [
    ['time', Cmd.SYSTEM_SET_TIME, encodeSetTime(Math.floor(nowMs / 1000), timezoneOffsetHours(tz, new Date(nowMs)))],
    ['timezone', Cmd.SYSTEM_SET_TIME_ZONE, encodeSetTimezone(tz)],
  ];
  if (site.latitude !== null && site.longitude !== null) {
    steps.push(['location', Cmd.SYSTEM_SET_LOCATION, encodeSetLocation({ latitude: site.latitude, longitude: site.longitude, city: site.name })]);
  }
  for (const [what, cmd, data] of steps) {
    try {
      const code = decodeCode(await client.request(Module.SYSTEM, cmd, data, 8000));
      if (code !== 0) log.warn({ what, code }, '[dwarf-schedule] the DWARF refused a clock/location setting');
    } catch (err) {
      log.warn({ what, err: err instanceof Error ? err.message : String(err) }, '[dwarf-schedule] no answer to a clock/location setting');
    }
  }
}

export type ExportResult =
  | { status: 'invalid'; preview: PreviewResult }
  | { status: 'conflict'; preview: PreviewResult; conflictScheduleIds: string[]; canReplace: boolean; previousLost?: boolean }
  | { status: 'sent'; preview: PreviewResult; scheduleId: string; deviceId: number; replaced: string[] }
  | { status: 'refused'; preview: PreviewResult; deviceCode: number; previousLost?: boolean };

async function readSchedules(client: DwarfClient) {
  return decodeGetAllReply(await client.request(Module.SHOOTING_SCHEDULE, Cmd.GET_ALL_SHOOTING_SCHEDULE, Buffer.alloc(0)));
}

function recordSent(preview: PreviewResult, telescopeId: string): void {
  PlannedSessions.inTransaction(() => {
    // Blocks that were in the stored copy and are not in this one are no longer on the telescope.
    PlannedSessions.clearExport(preview.scheduleId);
    PlannedSessions.markExported(preview.tasks.map(t => ({ id: t.blockId, hash: t.hash })), telescopeId, preview.scheduleId);
    PlannedSessions.fillCaptureSettings(preview.tasks.map(t => ({ id: t.blockId, exposureSec: t.exposure.sec, gain: t.gain })));
  });
}

async function syncNew(
  client: DwarfClient,
  input: PreviewInput & { replace?: boolean },
  preview: PreviewResult,
  model: DwarfModel,
  now: () => number,
): Promise<ExportResult> {
  const known = workingDeviceId.get(input.telescopeId);
  const candidates = known !== undefined ? [known, ...model.scheduleDeviceIds.filter(d => d !== known)] : model.scheduleDeviceIds;

  for (const deviceId of candidates) {
    const msg: ShootingScheduleMsg = toScheduleMsg(preview, deviceId, Math.floor(now() / 1000));
    const reply = decodeSyncReply(await client.request(Module.SHOOTING_SCHEDULE, Cmd.SYNC_SHOOTING_SCHEDULE, encodeScheduleRequest(msg), 15_000));
    log.info({ scheduleId: msg.scheduleId, deviceId, code: reply.code, conflicts: reply.timeConflictScheduleIds, canReplace: reply.canReplace }, '[dwarf-schedule] sync reply');

    if (reply.code === ScheduleErrorCode.DEVICE_ID_NOT_MATCH) continue;

    const conflict = reply.timeConflictScheduleIds.filter(id => id !== msg.scheduleId);
    if (reply.code === ScheduleErrorCode.TIME_CONFLICT || (reply.code !== 0 && conflict.length > 0)) {
      workingDeviceId.set(input.telescopeId, deviceId);
      if (!input.replace || !reply.canReplace) {
        return { status: 'conflict', preview, conflictScheduleIds: conflict, canReplace: reply.canReplace };
      }
      const rep = decodeReplaceReply(await client.request(Module.SHOOTING_SCHEDULE, Cmd.REPLACE_SHOOTING_SCHEDULE, encodeScheduleRequest(msg), 15_000));
      if (rep.code !== 0) return { status: 'refused', preview, deviceCode: rep.code };
      recordSent(preview, input.telescopeId);
      return { status: 'sent', preview, scheduleId: msg.scheduleId, deviceId, replaced: rep.replacedIds };
    }

    if (reply.code !== 0) return { status: 'refused', preview, deviceCode: reply.code };

    workingDeviceId.set(input.telescopeId, deviceId);
    recordSent(preview, input.telescopeId);
    return { status: 'sent', preview, scheduleId: msg.scheduleId, deviceId, replaced: [] };
  }
  return { status: 'refused', preview, deviceCode: ScheduleErrorCode.DEVICE_ID_NOT_MATCH };
}

/**
 * After a send that deleted the stored copy and then did not go through: leave the DWARF holding what it held.
 * `new` when the DWARF has the new schedule after all (only its answer was lost), `lost` when the old one could not be stored again.
 */
async function putBack(client: DwarfClient, previous: ShootingScheduleMsg, preview: PreviewResult): Promise<'restored' | 'new' | 'lost'> {
  const paramsOf = (tasks: Array<{ params: string }>) => tasks.map(t => t.params).sort().join('\n');
  try {
    const now = await readSchedules(client);
    if (now.code !== 0) return 'lost';
    const found = now.schedules.find(s => s.scheduleId === previous.scheduleId);
    if (found) return paramsOf(found.shootingTasks) === paramsOf(preview.tasks) ? 'new' : 'restored';
    const msg: ShootingScheduleMsg = {
      ...previous,
      state: ScheduleState.PENDING_SHOOT,
      result: 0,
      syncState: 0,
      shootingTasks: previous.shootingTasks.map(t => ({ ...t, state: 0, code: 0 })),
    };
    const reply = decodeSyncReply(await client.request(Module.SHOOTING_SCHEDULE, Cmd.SYNC_SHOOTING_SCHEDULE, encodeScheduleRequest(msg), 15_000));
    log.info({ scheduleId: msg.scheduleId, code: reply.code }, '[dwarf-schedule] put the previous schedule back');
    return reply.code === 0 ? 'restored' : 'lost';
  } catch (err) {
    log.warn({ scheduleId: previous.scheduleId, err: err instanceof Error ? err.message : String(err) }, '[dwarf-schedule] could not put the previous schedule back');
    return 'lost';
  }
}

export async function exportToDwarf(
  input: PreviewInput & { replace?: boolean },
  deps: ServiceDeps = {},
): Promise<ExportResult> {
  const preview = previewExport(input, deps);
  if (preview.errors.length > 0) return { status: 'invalid', preview };
  const host = preview.telescope.host;
  if (!host) throw new DwarfExportError('no-host', `${preview.telescope.name} has no IP address or hostname`);
  const { model } = profileAndModel(input.telescopeId);
  const now = deps.now ?? Date.now;

  // The stored copy of this night, from the moment it is deleted until something stands in its place.
  let deleted: ShootingScheduleMsg | null = null;
  try {
    return await withClient(host, deps, async client => {
      await syncClockAndPlace(client, now());

      // The DWARF answers -1 to a sync whose schedule id it already holds
      // (field-tested, V1.5.5.1), so sending again means deleting the stored
      // copy first. Never while it is shooting.
      const stored = await readSchedules(client);
      const previous = stored.code === 0 ? stored.schedules.find(s => s.scheduleId === preview.scheduleId) : undefined;
      if (previous) {
        if (previous.state === ScheduleState.SHOOTING) {
          return { status: 'refused', preview, deviceCode: ScheduleErrorCode.SHOOTING };
        }
        const del = decodeIdCode(await client.request(Module.SHOOTING_SCHEDULE, Cmd.DELETE_SHOOTING_SCHEDULE, encodeIdPassword(preview.scheduleId)));
        log.info({ scheduleId: preview.scheduleId, code: del.code }, '[dwarf-schedule] deleted stored copy before re-sending');
        if (del.code !== 0) return { status: 'refused', preview, deviceCode: del.code };
        // A finished or expired schedule has nothing left to shoot, so there is nothing to put back.
        if (previous.state === ScheduleState.COMPLETED || previous.state === ScheduleState.EXPIRED) PlannedSessions.clearExport(preview.scheduleId);
        else deleted = previous;
      }

      const result = await syncNew(client, input, preview, model, now);
      if (result.status === 'sent' || result.status === 'invalid' || !deleted) {
        deleted = null;
        return result;
      }
      const outcome = await putBack(client, deleted, preview);
      deleted = null;
      if (outcome === 'new') {
        recordSent(preview, input.telescopeId);
        return { status: 'sent', preview, scheduleId: preview.scheduleId, deviceId: workingDeviceId.get(input.telescopeId) ?? model.scheduleDeviceIds[0], replaced: [] };
      }
      if (outcome === 'restored') return result;
      PlannedSessions.clearExport(preview.scheduleId);
      return { ...result, previousLost: true };
    });
  } catch (err) {
    // The connection failed part way. `deleted` is set only between the delete and an answer, so try once more on a new one.
    const previous = deleted as ShootingScheduleMsg | null;
    if (!previous) throw err;
    let outcome: 'restored' | 'new' | 'lost';
    try {
      outcome = await withClient(host, deps, client => putBack(client, previous, preview));
    } catch {
      outcome = 'lost';
    }
    if (outcome === 'new') {
      recordSent(preview, input.telescopeId);
      return { status: 'sent', preview, scheduleId: preview.scheduleId, deviceId: workingDeviceId.get(input.telescopeId) ?? model.scheduleDeviceIds[0], replaced: [] };
    }
    if (outcome === 'restored') throw err;
    PlannedSessions.clearExport(preview.scheduleId);
    throw new DwarfExportError('previous-lost', `The send to ${preview.telescope.name} failed, and the schedule it held before is no longer on it`);
  }
}

export interface DeviceSchedule {
  scheduleId: string;
  name: string;
  state: number;
  result: number;
  startTime: string;
  endTime: string;
  locked: boolean;
  fromNebulis: boolean;
  tasks: DeviceScheduleTask[];
}

/** One task of a schedule stored on the device, read back from its params. */
export interface DeviceScheduleTask {
  name: string;
  startTime: string | null;
  endTime: string | null;
  state: number;
  /** The model's label (VIS / Astro / HO) when it is a built-in filter, else what the device stores. */
  filter: string | null;
  exposureSec: number | null;
  gain: number | null;
  /** The most frames that fit in the task's time; the count stored with it is ignored by the device. */
  count: number | null;
}

export async function listDeviceSchedules(telescopeId: string, deps: ServiceDeps = {}): Promise<DeviceSchedule[]> {
  const { profile, model } = profileAndModel(telescopeId);
  const host = hostFor(profile);
  if (!host) throw new DwarfExportError('no-host', `${profile.name} has no IP address or hostname`);
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  return withClient(host, deps, async client => {
    const r = decodeGetAllReply(await client.request(Module.SHOOTING_SCHEDULE, Cmd.GET_ALL_SHOOTING_SCHEDULE, Buffer.alloc(0)));
    if (r.code !== 0) throw new DwarfExportError('device-error', `The DWARF answered ${r.code}`, r.code);
    const iso = (s: number | undefined) => (s ? new Date(s * 1000).toISOString() : null);
    return r.schedules.map(s => ({
      scheduleId: s.scheduleId,
      name: s.scheduleName,
      state: s.state,
      result: s.result ?? 0,
      startTime: iso(s.startTime) ?? '',
      endTime: iso(s.endTime) ?? '',
      locked: s.lock === 1,
      fromNebulis: s.scheduleId.endsWith('.Nebulis'),
      tasks: s.shootingTasks.map(t => {
        let p: {
          name?: string; startTime?: number; endTime?: number; shutterIndex?: number; shutterName?: string;
          gainIndex?: number; filterModeIndex?: number; filterModeName?: string;
        } = {};
        try { p = JSON.parse(t.params) as typeof p; } catch { /* keep empty */ }
        // By name; a schedule made elsewhere may give the index only.
        const builtIn = p.filterModeName
          ? model.filters.find(f => f.name === p.filterModeName)
          : model.filters.find(f => f.index === p.filterModeIndex);
        const exposure = model.exposures.find(e => e.index === p.shutterIndex);
        const exposureSec = exposure?.sec ?? num(p.shutterName);
        return {
          name: p.name ?? '',
          startTime: iso(p.startTime),
          endTime: iso(p.endTime),
          state: t.state ?? 0,
          filter: builtIn?.label ?? (p.filterModeName || null),
          exposureSec,
          gain: num(p.gainIndex),
          count: p.startTime && p.endTime && exposureSec ? framesThatFit(p.startTime, p.endTime, exposureSec) : null,
        };
      }),
    }));
  });
}

export interface DeleteOptions {
  /** Also remove from the planner the blocks sent in this schedule that have not started yet. */
  removeBlocks?: boolean;
}

/**
 * Deletes a schedule from the DWARF. With `removeBlocks`, its blocks that have
 * not started leave the planner too: they will not be shot, and would end up as
 * "missed" nights. A block that has started stays, since it may have frames, and
 * so does one moved to another night after it was sent: it is a new plan. Blocks
 * are touched only once the device has deleted the schedule.
 */
export async function deleteDeviceSchedule(
  telescopeId: string, scheduleId: string, options: DeleteOptions = {}, deps: ServiceDeps = {},
): Promise<{ blocksRemoved: number }> {
  const { profile } = profileAndModel(telescopeId);
  const host = hostFor(profile);
  if (!host) throw new DwarfExportError('no-host', `${profile.name} has no IP address or hostname`);
  await withClient(host, deps, async client => {
    // Read first: the list the caller acted on may be older than the shoot.
    const stored = await readSchedules(client);
    if (stored.code !== 0) throw new DwarfExportError('device-error', `The DWARF answered ${stored.code}`, stored.code);
    if (stored.schedules.find(s => s.scheduleId === scheduleId)?.state === ScheduleState.SHOOTING) {
      throw new DwarfExportError('device-error', `The DWARF is shooting ${scheduleId}`, ScheduleErrorCode.SHOOTING);
    }
    const r = decodeIdCode(await client.request(Module.SHOOTING_SCHEDULE, Cmd.DELETE_SHOOTING_SCHEDULE, encodeIdPassword(scheduleId)));
    if (r.code !== 0) throw new DwarfExportError('device-error', `The DWARF refused to delete the schedule (${r.code})`, r.code);
  });
  return PlannedSessions.inTransaction(() => {
    let blocksRemoved = 0;
    if (options.removeBlocks) {
      const now = (deps.now ?? Date.now)();
      const timeZone = activeSiteTimeZone();
      for (const b of PlannedSessions.getExportedIn(profile.id, scheduleId)) {
        const start = Date.parse(b.startTime);
        if (start <= now || scheduleIdFor(nightOfInstant(start, timeZone), profile.id) !== scheduleId) continue;
        if (PlannedSessions.remove(b.id)) blocksRemoved++;
      }
    }
    PlannedSessions.clearExport(scheduleId);
    return { blocksRemoved };
  });
}

// ─── Load a device schedule back into the planner ───────────────────────────

/** Local hour a night starts at for loading: noon to noon, so a whole night
 *  (evening and the small hours) falls in one. */
const NIGHT_START_HOUR = 12;

/** The night (YYYY-MM-DD) an instant belongs to, noon to noon in `timeZone`. */
function nightOfInstant(ms: number, timeZone: string): string {
  const at = new Date(ms);
  const day = localDateKey(at, timeZone);
  return localParts(at, timeZone).hour >= NIGHT_START_HOUR ? day : addDaysToDateKey(day, -1);
}

/** Most tasks one schedule may bring into the planner; the same cap as a send. */
const MAX_LOADED_TASKS = 200;
/** 2100-01-01, in seconds. A task time beyond it is not a time. */
const MAX_TASK_TIME_SEC = 4_102_444_800;

/** Whether a task read from the device can become a planner block. The device is not trusted with the planner's table. */
function isLoadableTask(p: { ra?: unknown; dec?: unknown; startTime?: unknown; endTime?: unknown }): boolean {
  const within = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  return within(p.ra, 0, 24) && within(p.dec, -90, 90)
    && within(p.startTime, 1, MAX_TASK_TIME_SEC) && within(p.endTime, 1, MAX_TASK_TIME_SEC)
    && (p.endTime as number) > (p.startTime as number);
}

export interface LoadResult {
  /** Observing night the blocks were put on, YYYY-MM-DD. */
  night: string;
  created: number;
  updated: number;
  removed: number;
}

/** The catalog object a task names: its wellknownName (Nebulis sends the
 *  object id there) or its name, by designation, alias or exact name. */
function objectForTask(wellknownName: string, name: string): { id: string; name: string } {
  for (const candidate of [wellknownName, name]) {
    if (!candidate) continue;
    const entry = getCatalogEntry(resolveCanonicalId(candidate)) ?? findCatalogEntryByExactName(candidate);
    if (entry) return { id: entry.id, name: name || entry.name };
  }
  const id = wellknownName || name || 'Unknown';
  return { id, name: name || id };
}

/**
 * Puts a schedule stored on the DWARF back into the planner, as that
 * telescope's plan for the schedule's night: the blocks assigned to it there
 * become the schedule's tasks. A block a task came from (Nebulis task ids end in
 * `_b<blockId>`) is updated in place, keeping its notes and framing; other
 * tasks become new blocks; the other blocks assigned to the telescope that
 * night are removed. Blocks of other telescopes, or of none (they may be meant
 * for any telescope), are never removed. When the schedule is
 * the one Nebulis sends for that night, the blocks come back marked as sent.
 */
export async function loadDeviceSchedule(telescopeId: string, scheduleId: string, deps: ServiceDeps = {}): Promise<LoadResult> {
  const { profile, model } = profileAndModel(telescopeId);
  const host = hostFor(profile);
  if (!host) throw new DwarfExportError('no-host', `${profile.name} has no IP address or hostname`);
  const schedule = await withClient(host, deps, async client => {
    const r = decodeGetAllReply(await client.request(Module.SHOOTING_SCHEDULE, Cmd.GET_ALL_SHOOTING_SCHEDULE, Buffer.alloc(0)));
    if (r.code !== 0) throw new DwarfExportError('device-error', `The DWARF answered ${r.code}`, r.code);
    return r.schedules.find(s => s.scheduleId === scheduleId) ?? null;
  });
  if (!schedule) throw new DwarfExportError('not-found', `${profile.name} has no schedule ${scheduleId}`);

  const timeZone = activeSiteTimeZone();
  if (schedule.shootingTasks.length > MAX_LOADED_TASKS) {
    throw new DwarfExportError('device-error', `The schedule ${scheduleId} has more than ${MAX_LOADED_TASKS} tasks`);
  }
  const tasks = schedule.shootingTasks
    .map(t => {
      let p: {
        name?: string; wellknownName?: string; ra?: number; dec?: number; startTime?: number; endTime?: number;
        shutterIndex?: number; gainIndex?: number; count?: number; filterModeIndex?: number; filterModeName?: string;
      } = {};
      try { p = JSON.parse(t.params) as typeof p; } catch { /* skipped below */ }
      return { taskId: t.scheduleTaskId ?? '', p };
    })
    .sort((a, b) => (a.p.startTime ?? 0) - (b.p.startTime ?? 0));
  // All or nothing: Load removes the telescope's blocks that no task matches, so a task skipped here would delete its block.
  if (tasks.length === 0 || !tasks.every(t => isLoadableTask(t.p))) {
    throw new DwarfExportError('device-error', `The schedule ${scheduleId} has a task Nebulis cannot read`);
  }

  const night = /^Nebulis (\d{4}-\d{2}-\d{2})$/.exec(schedule.scheduleName)?.[1] ?? nightOfInstant(tasks[0].p.startTime! * 1000, timeZone);
  const from = zonedDateTimeToUtc(night, { hour: NIGHT_START_HOUR }, timeZone).toISOString();
  const to = zonedDateTimeToUtc(addDaysToDateKey(night, 1), { hour: NIGHT_START_HOUR }, timeZone).toISOString();
  // Blocks a task can have come from: the telescope's own, and unassigned ones.
  const existing = PlannedSessions.getInRange(from, to).filter(b => !b.telescopeId || b.telescopeId === profile.id);
  const byId = new Map(existing.map(b => [b.id, b]));
  const ownPrefix = scheduleId.replace(/\.Nebulis$/, '') + '_b';

  let created = 0, updated = 0, removed = 0;
  const kept = new Set<number>();
  PlannedSessions.inTransaction(() => {
  for (const { taskId, p } of tasks) {
    const object = objectForTask(p.wellknownName ?? '', p.name ?? '');
    const builtIn = p.filterModeName
      ? model.filters.find(f => f.name === p.filterModeName)
      : model.filters.find(f => f.index === p.filterModeIndex);
    const exposure = model.exposures.find(e => e.index === p.shutterIndex);
    const fields = {
      startTime: new Date(p.startTime! * 1000).toISOString(),
      endTime: new Date(p.endTime! * 1000).toISOString(),
      telescopeId: profile.id,
      exposureSec: exposure?.sec ?? null,
      gain: typeof p.gainIndex === 'number' ? p.gainIndex : null,
    };
    const source = taskId.startsWith(ownPrefix) ? byId.get(Number(taskId.slice(ownPrefix.length))) : undefined;
    const filter = builtIn
      ? { filter: builtIn.label, filterBand: builtIn.label === 'HO' ? 'narrowband' as const : 'broadband' as const }
      : {};
    if (source && !kept.has(source.id) && source.objectId === object.id) {
      PlannedSessions.update(source.id, { ...fields, ...filter, skipped: false });
      kept.add(source.id);
      updated++;
    } else {
      const block = PlannedSessions.create({ objectId: object.id, objectName: object.name, ra: p.ra!, dec: p.dec!, ...fields, ...filter });
      PlannedSessions.update(block.id, fields);
      kept.add(block.id);
      created++;
    }
  }
  for (const b of existing) {
    if (b.telescopeId === profile.id && !kept.has(b.id) && PlannedSessions.remove(b.id)) removed++;
  }
  });

  // The planner now matches what the device holds: mark the blocks sent when
  // the schedule is the one Nebulis keeps for this night and telescope.
  if (scheduleId === scheduleIdFor(night, profile.id)) {
    const preview = previewExport({ night, telescopeId: profile.id, sessionIds: [...kept] }, deps);
    // Sent when the device last received it, not now.
    const sentAt = schedule.updatedTime || schedule.createdTime;
    PlannedSessions.markExported(
      preview.tasks.map(t => ({ id: t.blockId, hash: t.hash })), profile.id, scheduleId,
      sentAt ? new Date(sentAt * 1000).toISOString() : undefined,
    );
  }
  log.info({ scheduleId, night, created, updated, removed }, '[dwarf-schedule] loaded into the planner');
  return { night, created, updated, removed };
}
