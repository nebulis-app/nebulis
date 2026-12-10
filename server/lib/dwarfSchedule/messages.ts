/**
 * The DWARF messages Nebulis sends and reads, written field by field from the
 * device's .proto files (stevejcl/dwarf_python_api, branch multi_V3:
 * base.proto, system.proto, shooting_schedule.proto, protocol.proto).
 */
import { ProtoReader, ProtoWriter } from './protobuf.js';

// ─── Envelope (base.proto WsPacket) ─────────────────────────────────────────

/** Protocol version and envelope device id of the v3 family (DWARF 3, mini).
 *  Same values as dwarf_python_api and dwarfAlp's device profile. */
export const WS_MAJOR_VERSION = 1;
export const WS_MINOR_VERSION = 20;
export const WS_DEVICE_ID = 4;

export const MessageType = { REQUEST: 0, REPLY: 1, NOTIFY: 2, RESPONSE: 3 } as const;

export const Module = { SYSTEM: 4, NOTIFY: 9, SHOOTING_SCHEDULE: 13 } as const;

export const Cmd = {
  SYSTEM_SET_TIME: 13000,
  SYSTEM_SET_TIME_ZONE: 13001,
  SYSTEM_SET_LOCATION: 13010,
  NOTIFY_SHOOTING_SCHEDULE_RESULT_AND_STATE: 15248,
  SYNC_SHOOTING_SCHEDULE: 16100,
  CANCEL_SHOOTING_SCHEDULE: 16101,
  GET_ALL_SHOOTING_SCHEDULE: 16102,
  REPLACE_SHOOTING_SCHEDULE: 16105,
  DELETE_SHOOTING_SCHEDULE: 16108,
} as const;

export interface WsPacket {
  majorVersion: number;
  minorVersion: number;
  deviceId: number;
  moduleId: number;
  cmd: number;
  type: number;
  data: Buffer;
  clientId: string;
}

export function encodeWsPacket(p: { moduleId: number; cmd: number; type?: number; data: Buffer; clientId: string }): Buffer {
  return new ProtoWriter()
    .int(1, WS_MAJOR_VERSION)
    .int(2, WS_MINOR_VERSION)
    .int(3, WS_DEVICE_ID)
    .int(4, p.moduleId)
    .int(5, p.cmd)
    .int(6, p.type ?? MessageType.REQUEST)
    .bytes(7, p.data)
    .string(8, p.clientId)
    .finish();
}

export function decodeWsPacket(buf: Buffer): WsPacket {
  const r = new ProtoReader(buf);
  return {
    majorVersion: r.uint(1),
    minorVersion: r.uint(2),
    deviceId: r.uint(3),
    moduleId: r.uint(4),
    cmd: r.uint(5),
    type: r.uint(6),
    data: r.bytes(7),
    clientId: r.string(8),
  };
}

/** base.proto ComResponse: just a code. */
export function decodeCode(buf: Buffer, field = 1): number {
  return new ProtoReader(buf).int32(field);
}

// ─── System (system.proto) ──────────────────────────────────────────────────

export function encodeSetTime(epochSec: number, timezoneOffsetHours: number): Buffer {
  return new ProtoWriter().int(1, epochSec).double(2, timezoneOffsetHours).finish();
}

export function encodeSetTimezone(ianaName: string): Buffer {
  return new ProtoWriter().string(1, ianaName).finish();
}

export function encodeSetLocation(loc: { latitude: number; longitude: number; altitude?: number; city?: string }): Buffer {
  return new ProtoWriter()
    .double(1, loc.latitude)
    .double(2, loc.longitude)
    .double(3, loc.altitude ?? 0)
    .string(6, loc.city ?? '')
    .bool(8, true)
    .finish();
}

// ─── Shooting schedule (shooting_schedule.proto) ────────────────────────────

export const ScheduleState = { INITIALIZED: 0, PENDING_SHOOT: 1, SHOOTING: 2, COMPLETED: 3, EXPIRED: 4 } as const;

export interface ShootingTaskMsg {
  scheduleId: string;
  /** JSON string of the task's business fields (see build.ts). */
  params: string;
  state?: number;
  code?: number;
  createdTime?: number;
  updatedTime?: number;
  scheduleTaskId?: string;
  paramMode: number;
  paramVersion: number;
  createFrom: number;
}

export interface ShootingScheduleMsg {
  scheduleId: string;
  scheduleName: string;
  deviceId: number;
  macAddress?: string;
  startTime: number;
  endTime: number;
  result?: number;
  createdTime: number;
  updatedTime: number;
  state: number;
  lock: number;
  password: string;
  shootingTasks: ShootingTaskMsg[];
  paramMode: number;
  paramVersion: number;
  /** JSON string: { longitude, latitude, cityName, focusMode, calibrationMode }. */
  params: string;
  scheduleTime: number;
  syncState?: number;
}

export function encodeShootingTask(t: ShootingTaskMsg): Buffer {
  return new ProtoWriter()
    .string(1, t.scheduleId)
    .string(2, t.params)
    .int(3, t.state)
    .int(4, t.code)
    .int(5, t.createdTime)
    .int(6, t.updatedTime)
    .string(7, t.scheduleTaskId)
    .int(8, t.paramMode)
    .int(9, t.paramVersion)
    .int(10, t.createFrom)
    .finish();
}

export function encodeShootingSchedule(s: ShootingScheduleMsg): Buffer {
  const w = new ProtoWriter()
    .string(1, s.scheduleId)
    .string(2, s.scheduleName)
    .int(3, s.deviceId)
    .string(4, s.macAddress)
    .int(5, s.startTime)
    .int(6, s.endTime)
    .int(7, s.result)
    .int(8, s.createdTime)
    .int(9, s.updatedTime)
    .int(10, s.state)
    .int(11, s.lock)
    .string(12, s.password);
  for (const task of s.shootingTasks) w.message(13, encodeShootingTask(task));
  return w
    .int(14, s.paramMode)
    .int(15, s.paramVersion)
    .string(16, s.params)
    .int(17, s.scheduleTime)
    .int(18, s.syncState)
    .finish();
}

export function decodeShootingTask(buf: Buffer): ShootingTaskMsg {
  const r = new ProtoReader(buf);
  return {
    scheduleId: r.string(1),
    params: r.string(2),
    state: r.uint(3),
    code: r.int32(4),
    createdTime: r.int64(5),
    updatedTime: r.int64(6),
    scheduleTaskId: r.string(7),
    paramMode: r.int32(8),
    paramVersion: r.int32(9),
    createFrom: r.int32(10),
  };
}

export function decodeShootingSchedule(buf: Buffer): ShootingScheduleMsg {
  const r = new ProtoReader(buf);
  return {
    scheduleId: r.string(1),
    scheduleName: r.string(2),
    deviceId: r.int32(3),
    macAddress: r.string(4),
    startTime: r.int64(5),
    endTime: r.int64(6),
    result: r.uint(7),
    createdTime: r.int64(8),
    updatedTime: r.int64(9),
    state: r.uint(10),
    lock: r.int32(11),
    password: r.string(12),
    shootingTasks: r.repeated(13).map(decodeShootingTask),
    paramMode: r.int32(14),
    paramVersion: r.int32(15),
    params: r.string(16),
    scheduleTime: r.int64(17),
    syncState: r.uint(18),
  };
}

/** ReqSyncShootingSchedule / ReqReplaceShootingSchedule: the schedule in field 1. */
export function encodeScheduleRequest(s: ShootingScheduleMsg): Buffer {
  return new ProtoWriter().message(1, encodeShootingSchedule(s)).finish();
}

export interface SyncReply {
  schedule: ShootingScheduleMsg | null;
  timeConflictScheduleIds: string[];
  code: number;
  canReplace: boolean;
}

/** ResSyncShootingSchedule. */
export function decodeSyncReply(buf: Buffer): SyncReply {
  const r = new ProtoReader(buf);
  const sched = r.repeated(1)[0];
  return {
    schedule: sched ? decodeShootingSchedule(sched) : null,
    timeConflictScheduleIds: r.repeated(2).map(b => b.toString('utf8')),
    code: r.int32(3),
    canReplace: r.bool(4),
  };
}

/** ResReplaceShootingSchedule: { schedule, replaced[], code }. */
export function decodeReplaceReply(buf: Buffer): { schedule: ShootingScheduleMsg | null; replacedIds: string[]; code: number } {
  const r = new ProtoReader(buf);
  const sched = r.repeated(1)[0];
  return {
    schedule: sched ? decodeShootingSchedule(sched) : null,
    replacedIds: r.repeated(2).map(b => decodeShootingSchedule(b).scheduleId),
    code: r.int32(3),
  };
}

/** ResGetAllShootingSchedule. */
export function decodeGetAllReply(buf: Buffer): { schedules: ShootingScheduleMsg[]; code: number } {
  const r = new ProtoReader(buf);
  return { schedules: r.repeated(1).map(decodeShootingSchedule), code: r.int32(2) };
}

/** ReqCancel/ReqDelete/ReqLock/ReqUnlock: { id, password }. */
export function encodeIdPassword(id: string, password = ''): Buffer {
  return new ProtoWriter().string(1, id).string(2, password).finish();
}

/** ResDelete/ResCancel: { id, code }. */
export function decodeIdCode(buf: Buffer): { id: string; code: number } {
  const r = new ProtoReader(buf);
  return { id: r.string(1), code: r.int32(2) };
}

// ─── Error codes (protocol.proto) ───────────────────────────────────────────

export const ScheduleErrorCode = {
  DEVICE_ID_NOT_MATCH: -16300,
  INVALID_SHOOTING_DURATION: -16301,
  TIME_CONFLICT: -16302,
  DATABASE_OPERATION_FAILED: -16305,
  PASSWORD_ERROR: -16306,
  SHOOTING: -16307,
  START_TIME_TOO_FAR: -16308,
  DEVICE_BUSY: -16309,
  INTERRUPTED: -16310,
  NOT_SYNCED: -16311,
} as const;
