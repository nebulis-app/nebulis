/**
 * Sending planned blocks to a DWARF as an on-device shooting schedule
 * (server/lib/dwarfSchedule/): wire encoding, schedule building and
 * validation, and the export flow against a fake telescope.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-dwarfschedule-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import db from '../../server/lib/db';
import * as PlannedSessions from '../../server/lib/plannedSessions';
import { createProfile } from '../../server/lib/telescopes';
import { createSite, listSites, deleteSite } from '../../server/lib/observingSites';
import { ProtoReader, ProtoWriter } from '../../server/lib/dwarfSchedule/protobuf';
import {
  Cmd, Module, MessageType, decodeWsPacket, encodeWsPacket, encodeScheduleRequest, decodeShootingSchedule,
  decodeSyncReply, encodeSetTime, encodeShootingSchedule, ScheduleErrorCode,
} from '../../server/lib/dwarfSchedule/messages';
import { DWARF_MODELS, exposureFor, filterFor, gainIsValid, gainsOf } from '../../server/lib/dwarfSchedule/models';
import { buildSchedule, framesThatFit, scheduleIdFor, toScheduleMsg, START_AHEAD_MAX_SEC } from '../../server/lib/dwarfSchedule/build';
import {
  exportToDwarf, previewExport, listDeviceSchedules, deleteDeviceSchedule, listDwarfTelescopes, loadDeviceSchedule,
  timezoneOffsetHours, DwarfExportError,
} from '../../server/lib/dwarfSchedule/service';
import type { WebSocketLike } from '../../server/lib/dwarfSchedule/client';

afterAll(() => {
  try { fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }); } catch { /* EBUSY on Windows */ }
});

const D3 = DWARF_MODELS['dwarf-3']!;
const NOW = Date.parse('2026-12-01T18:00:00Z');
const SITE = { name: 'Test site', latitude: 40.5, longitude: -3.7, minAlt: 20 };

function block(over: Partial<PlannedSessions.PlannedSession> = {}): PlannedSessions.PlannedSession {
  return {
    id: 1, objectId: 'M31', objectName: 'M31', ra: 0.712, dec: 41.27,
    startTime: '2026-12-01T20:00:00.000Z', endTime: '2026-12-01T22:00:00.000Z',
    notes: '', framingSetup: null, filterBand: null, filter: 'Astro', skipped: 0,
    telescopeId: 'p1', exposureSec: 60, gain: 60,
    dwarfScheduleId: null, dwarfExportedAt: null, dwarfExportHash: null,
    createdAt: '', updatedAt: '',
    ...over,
  };
}

const build = (blocks: PlannedSessions.PlannedSession[], now = NOW) =>
  buildSchedule({ night: '2026-12-01', profileId: 'p1', model: D3, site: SITE, blocks, now });

// ─── Encoding ───────────────────────────────────────────────────────────────

describe('protobuf encoding', () => {
  it('writes a request envelope byte for byte', () => {
    // major 1, minor 20, device 4, module 13, cmd 16102 (0x3EE6 → E6 7D), type 0 and empty data omitted, client "abc".
    const bytes = encodeWsPacket({ moduleId: 13, cmd: 16102, data: Buffer.alloc(0), clientId: 'abc' });
    expect(bytes.toString('hex')).toBe('0801101418042' + '00d28e67d' + '4203616263');
  });

  it('round-trips an envelope', () => {
    const p = decodeWsPacket(encodeWsPacket({ moduleId: 4, cmd: 13000, type: MessageType.REPLY, data: Buffer.from([1, 2]), clientId: 'x' }));
    expect(p).toMatchObject({ majorVersion: 1, minorVersion: 20, deviceId: 4, moduleId: 4, cmd: 13000, type: 1, clientId: 'x' });
    expect([...p.data]).toEqual([1, 2]);
  });

  it('writes and reads negative int32 codes as 64-bit two’s complement', () => {
    const buf = new ProtoWriter().int(3, ScheduleErrorCode.TIME_CONFLICT).finish();
    expect(buf.length).toBe(11); // tag + 10-byte varint
    expect(new ProtoReader(buf).int32(3)).toBe(-16302);
  });

  it('encodes doubles little-endian and leaves proto3 defaults out', () => {
    expect(encodeSetTime(1_700_000_000, 0).toString('hex')).toBe('0880e2cfaa06');
    const withTz = new ProtoReader(encodeSetTime(1_700_000_000, 1));
    expect(withTz.double(2)).toBe(1);
  });

  it('round-trips a schedule with its tasks', () => {
    const built = build([block()]);
    const msg = toScheduleMsg(built, 3, 1_764_612_000);
    const back = decodeShootingSchedule(encodeShootingSchedule(msg));
    expect(back).toMatchObject({ scheduleId: msg.scheduleId, deviceId: 3, startTime: msg.startTime, endTime: msg.endTime, state: 1, paramVersion: 1 });
    expect(back.shootingTasks).toHaveLength(1);
    expect(back.shootingTasks[0]).toMatchObject({ params: msg.shootingTasks[0].params, paramVersion: 1, createFrom: 2 });
  });
});

// ─── Model tables ───────────────────────────────────────────────────────────

describe('DWARF 3 capabilities', () => {
  it('maps exposures to the device indices and refuses anything else', () => {
    expect(exposureFor(D3, 60)).toMatchObject({ index: 162, name: '60' });
    expect(exposureFor(D3, 1.3)).toMatchObject({ index: 123 });
    expect(exposureFor(D3, 20)).toBeNull();
    expect(exposureFor(D3, 180)).toBeNull(); // mini only
  });

  it('accepts gains 40–240 in steps of 10', () => {
    expect(gainIsValid(D3, 60)).toBe(true);
    expect(gainIsValid(D3, 65)).toBe(false);
    expect(gainIsValid(D3, 30)).toBe(false);
  });

  it('reads the filter, or guesses it from the band', () => {
    expect(filterFor(D3, 'HO', null)).toMatchObject({ filter: { index: 2 }, guessed: false });
    expect(filterFor(D3, 'Duo-Band', null)).toMatchObject({ filter: { index: 2 } });
    expect(filterFor(D3, 'vis', null)).toMatchObject({ filter: { index: 0 } });
    expect(filterFor(D3, null, 'narrowband')).toMatchObject({ filter: { label: 'HO' }, guessed: true });
    expect(filterFor(D3, null, null)).toMatchObject({ filter: { label: 'Astro' }, guessed: true });
    expect(filterFor(D3, 'Ha', null)).toMatchObject({ error: 'unknown-filter', given: 'Ha' });
  });
});

// ─── Building and validating ────────────────────────────────────────────────

describe('buildSchedule', () => {
  it('sends a name the telescope can use for a folder', () => {
    const r = build([block({ objectId: 'C2025R3PANSTARRS', objectName: 'C/2025 R3 (PANSTARRS)' })]);
    expect(JSON.parse(r.tasks[0].params).name).toBe('C-2025 R3 (PANSTARRS)');
  });

  it('builds a task with the DWARF field layout', () => {
    const r = build([block()]);
    expect(r.errors).toEqual([]);
    expect(r.tasks).toHaveLength(1);
    const p = JSON.parse(r.tasks[0].params);
    expect(Object.keys(p)).toEqual([
      'name', 'wellknownName', 'ra', 'dec', 'startTime', 'endTime', 'shutterIndex', 'shutterName', 'gainIndex', 'gainName',
      'count', 'stacked', 'filterModeIndex', 'filterModeName', 'isMosaicMode', 'horizontalScale', 'verticalScale', 'rotation',
      'atlasSortTypeValue', 'cometQueryName',
    ]);
    expect(p).toMatchObject({
      name: 'M31', ra: 0.712, dec: 41.27, shutterIndex: 162, shutterName: '60', gainIndex: 60, gainName: '60',
      count: 120, filterModeIndex: 1, filterModeName: 'Astro Filter', isMosaicMode: false, horizontalScale: 100, rotation: -1,
      startTime: Date.parse('2026-12-01T20:00:00Z') / 1000, endTime: Date.parse('2026-12-01T22:00:00Z') / 1000,
    });
    expect(r.startSec).toBe(p.startTime);
    expect(r.endSec).toBe(p.endTime);
    expect(JSON.parse(r.params)).toEqual({ longitude: -3.7, latitude: 40.5, cityName: 'Test site', focusMode: 0, calibrationMode: 0 });
  });

  it('rounds to whole minutes inward and says so', () => {
    const r = build([block({ startTime: '2026-12-01T20:00:30.000Z', endTime: '2026-12-01T21:00:45.000Z' })]);
    expect(r.tasks[0].startSec % 60).toBe(0);
    expect(r.tasks[0].endSec % 60).toBe(0);
    expect(r.tasks[0].startSec).toBe(Date.parse('2026-12-01T20:01:00Z') / 1000);
    expect(r.tasks[0].endSec).toBe(Date.parse('2026-12-01T21:00:00Z') / 1000);
    expect(r.warnings.map(w => w.code)).toContain('trimmed');
  });

  it('refuses an exposure the model does not list, with the valid ones', () => {
    const r = build([block({ exposureSec: 20 })]);
    expect(r.tasks).toEqual([]);
    expect(r.errors[0]).toMatchObject({ code: 'invalid-exposure', blockId: 1 });
    expect(r.errors[0].data?.allowed).toContain(30);
  });

  it('requires exposure and gain, and a valid gain', () => {
    expect(build([block({ exposureSec: null })]).errors.map(e => e.code)).toContain('missing-exposure');
    expect(build([block({ gain: null })]).errors.map(e => e.code)).toContain('missing-gain');
    expect(build([block({ gain: 65 })]).errors.map(e => e.code)).toContain('invalid-gain');
  });

  it('refuses an unknown filter and overlapping blocks', () => {
    expect(build([block({ filter: 'Ha' })]).errors.map(e => e.code)).toContain('unknown-filter');
    const r = build([
      block({ id: 1 }),
      block({ id: 2, objectName: 'M33', startTime: '2026-12-01T21:00:00.000Z', endTime: '2026-12-01T23:00:00.000Z' }),
    ]);
    expect(r.errors).toEqual([expect.objectContaining({ code: 'overlap', blockId: 2, data: expect.objectContaining({ otherBlockId: 1 }) })]);
  });

  it('skips skipped blocks, refuses ended ones and warns on started ones', () => {
    expect(build([block({ skipped: 1 }), block({ id: 2 })]).warnings.map(w => w.code)).toContain('skipped');
    expect(build([block()], Date.parse('2026-12-01T23:00:00Z')).errors.map(e => e.code)).toContain('in-past');
  });

  it('refuses a schedule whose first block starts more than 12 hours ahead', () => {
    const start = Date.parse(block().startTime);
    const early = build([block()], start - 13 * 3600_000);
    expect(early.errors).toEqual([expect.objectContaining({ code: 'too-far-ahead', data: { sendFrom: expect.any(String) } })]);
    // Sendable from 12 h before the start, minus the margin.
    expect(Date.parse(early.errors[0].data!.sendFrom as string)).toBe(Math.ceil(start / 60_000) * 60_000 - START_AHEAD_MAX_SEC * 1000);
    expect(build([block()], start - 11 * 3600_000).errors.map(e => e.code)).not.toContain('too-far-ahead');
    expect(build([block()], Date.parse('2026-12-01T21:00:00Z')).warnings.map(w => w.code)).toContain('already-started');
  });

  it('warns about a mosaic it does not send yet and a low target', () => {
    const r = build([block({ framingSetup: JSON.stringify({ cols: 2, rows: 1, overlap: 0.1, rotationDeg: 0 }) })]);
    expect(r.warnings.map(w => w.code)).toContain('mosaic-ignored');
    // Dec -60 never rises above 20° from 40.5° N.
    expect(build([block({ dec: -60 })]).warnings.map(w => w.code)).toContain('low-altitude');
  });

  it('sends the most frames that fit, since the device shoots until the block ends', () => {
    const t0 = 1_797_376_762;
    expect(framesThatFit(t0, t0 + 348, 10)).toBe(34);
    expect(framesThatFit(t0, t0 + 5, 10)).toBe(1);
    const task = build([block({})]).tasks[0];
    expect(task.count).toBe(framesThatFit(task.startSec, task.endSec, task.exposure.sec));
    expect(JSON.parse(task.params).count).toBe(task.count);
  });

  it('keeps the schedule id stable per night and telescope', () => {
    expect(scheduleIdFor('2026-12-01', 'p1')).toBe(scheduleIdFor('2026-12-01', 'p1'));
    expect(scheduleIdFor('2026-12-01', 'p1')).not.toBe(scheduleIdFor('2026-12-02', 'p1'));
    expect(scheduleIdFor('2026-12-01', 'p1')).toMatch(/^nebulis_20261201_[0-9a-f]{8}\.Nebulis$/);
  });
});

describe('timezoneOffsetHours', () => {
  it('follows daylight saving time', () => {
    expect(timezoneOffsetHours('Europe/Madrid', new Date('2026-12-01T12:00:00Z'))).toBe(1);
    expect(timezoneOffsetHours('Europe/Madrid', new Date('2026-07-01T12:00:00Z'))).toBe(2);
    expect(timezoneOffsetHours('Asia/Kolkata', new Date('2026-07-01T12:00:00Z'))).toBe(5.5);
  });
});

describe('task ids', () => {
  it('gives every task its own non-empty id', () => {
    const built = build([
      block({ id: 1 }),
      block({ id: 2, startTime: '2026-12-01T22:00:00.000Z', endTime: '2026-12-01T23:00:00.000Z' }),
    ]);
    const ids = toScheduleMsg(built, 2, 1).shootingTasks.map(t => t.scheduleTaskId);
    expect(ids).toEqual([`${built.scheduleId.replace(/\.Nebulis$/, '')}_b1`, `${built.scheduleId.replace(/\.Nebulis$/, '')}_b2`]);
    const sent = decodeShootingSchedule(new ProtoReader(encodeScheduleRequest(toScheduleMsg(built, 2, 1))).repeated(1)[0]);
    expect(sent.shootingTasks.map(t => t.scheduleTaskId)).toEqual(ids);
  });
});

describe('telescope per block', () => {
  it('takes blocks of the telescope and unassigned ones, not those of another telescope', () => {
    const r = build([
      block({ id: 1 }),
      block({ id: 2, telescopeId: null, startTime: '2026-12-01T22:00:00.000Z', endTime: '2026-12-01T23:00:00.000Z' }),
      block({ id: 3, telescopeId: 'seestar', startTime: '2026-12-01T23:00:00.000Z', endTime: '2026-12-02T00:00:00.000Z' }),
    ]);
    expect(r.tasks.map(t => t.blockId)).toEqual([1, 2]);
    expect(r.errors).toEqual([]);
  });

  it('has nothing to send when every block is another telescope\'s', () => {
    const r = build([block({ telescopeId: 'seestar' })]);
    expect(r.tasks).toEqual([]);
    expect(r.errors).toEqual([{ code: 'no-blocks' }]);
  });
});

describe('DWARF II', () => {
  const D2 = DWARF_MODELS['dwarf-2']!;
  it('stops at 15 s, has two filters and is not field-tested', () => {
    expect(D2.exposures.at(-1)).toEqual({ sec: 15, index: 156, name: '15' });
    expect(exposureFor(D2, 30)).toBeNull();
    expect(D2.filters).toEqual([]);
    expect(filterFor(D2, null, 'narrowband')).toEqual({ filter: null, guessed: false });
    // No filter to choose: whatever filter the block names is ignored.
    expect(filterFor(D2, 'HO', null)).toEqual({ filter: null, guessed: false });
    expect(D2.scheduleDeviceIds).toEqual([1]);
    expect(D2.fieldTested).toBe(false);
    expect(gainsOf(D2)).toEqual([40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200, 210, 220, 230, 240]);
    expect(DWARF_MODELS['dwarf-3']!.fieldTested).toBe(true);
  });
});

describe('only built-in filters', () => {
  it('refuses an external filter, since the device cannot change it between blocks', () => {
    expect(filterFor(D3, 'L-eXtreme', null)).toEqual({ error: 'unknown-filter', given: 'L-eXtreme' });
    const bad = build([block({ filter: 'L-eXtreme' })]);
    expect(bad.tasks).toEqual([]);
    expect(bad.errors).toEqual([expect.objectContaining({ code: 'unknown-filter', data: expect.objectContaining({ allowed: ['VIS', 'Astro', 'HO'] }) })]);
  });

  it('sends a DWARF II task with no filter', () => {
    const r = buildSchedule({ night: '2026-12-01', profileId: 'p1', model: DWARF_MODELS['dwarf-2']!, site: SITE, blocks: [block({ filter: null, exposureSec: 15 })], now: NOW });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map(w => w.code)).not.toContain('filter-guessed');
    expect(JSON.parse(r.tasks[0].params)).toMatchObject({ filterModeIndex: 0, filterModeName: '', shutterIndex: 156 });
    // A filter named on the block is ignored: the DWARF II has none to set.
    const named = buildSchedule({ night: '2026-12-01', profileId: 'p1', model: DWARF_MODELS['dwarf-2']!, site: SITE, blocks: [block({ filter: 'UHC', exposureSec: 15 })], now: NOW });
    expect(named.errors).toEqual([]);
    expect(JSON.parse(named.tasks[0].params)).toMatchObject({ filterModeIndex: 0, filterModeName: '' });
  });
});

// ─── Export flow against a fake telescope ───────────────────────────────────

type Responder = (cmd: number, data: Buffer) => Buffer | null;

/** A DWARF that answers each request with `responder` (null = no answer). */
/** A responder's answer for "the connection drops here". */
const DROP = Buffer.from('drop');

function fakeDwarf(responder: Responder, opts: { refuse?: boolean; occupied?: boolean } = {}) {
  const sent: Array<{ moduleId: number; cmd: number; data: Buffer }> = [];
  class FakeSocket implements WebSocketLike {
    binaryType = 'arraybuffer';
    readyState = 0;
    private listeners: Record<string, Array<(ev: { data?: unknown; code?: number }) => void>> = {};
    constructor(readonly url: string) {
      setTimeout(() => {
        if (opts.refuse) { this.emit('error', {}); this.emit('close', {}); return; }
        this.readyState = 1;
        this.emit('open', {});
        // Accepts, then closes at once, as a DWARF held by another client does.
        if (opts.occupied) setTimeout(() => { this.readyState = 3; this.emit('close', { code: 4409 }); }, 0);
      }, 0);
    }
    addEventListener(type: string, l: (ev: { data?: unknown; code?: number }) => void) { (this.listeners[type] ??= []).push(l); }
    private emit(type: string, ev: { data?: unknown; code?: number }) { for (const l of this.listeners[type] ?? []) l(ev); }
    send(raw: Uint8Array | string) {
      if (typeof raw === 'string') return;
      const p = decodeWsPacket(Buffer.from(raw));
      sent.push({ moduleId: p.moduleId, cmd: p.cmd, data: p.data });
      const reply = responder(p.cmd, p.data);
      if (reply === null) return;
      // The connection drops instead of answering.
      if (reply === DROP) { this.readyState = 3; setTimeout(() => this.emit('close', {}), 0); return; }
      const out = encodeWsPacket({ moduleId: p.moduleId, cmd: p.cmd, type: MessageType.REPLY, data: reply, clientId: p.clientId });
      setTimeout(() => this.emit('message', { data: out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) }), 0);
    }
    close() { this.readyState = 3; }
  }
  return { WebSocketImpl: FakeSocket, sent };
}

const ok = () => new ProtoWriter().int(1, 0).finish();
const syncReply = (code: number, conflicts: string[] = [], canReplace = false) => {
  const w = new ProtoWriter();
  for (const id of conflicts) w.string(2, id);
  return w.int(3, code).bool(4, canReplace).finish();
};

describe('exportToDwarf', () => {
  let profileId: string;
  const blockIds: number[] = [];

  beforeEach(() => {
    db.prepare('DELETE FROM plannedSessions').run();
    for (const s of listSites()) deleteSite(s.id);
    db.prepare('DELETE FROM observingSites').run();
    createSite({ name: 'Test site', latitude: 40.5, longitude: -3.7, isDefault: true, timezone: 'Europe/Madrid' });
    db.prepare('DELETE FROM telescopeProfiles').run();
    profileId = createProfile({ name: 'My DWARF', model: 'Dwarf 3', kind: 'dwarf-3', hostname: '192.0.2.10', autoImportEnabled: false }).id;
    blockIds.length = 0;
    const b = PlannedSessions.create({ objectId: 'M31', objectName: 'M31', ra: 0.712, dec: 41.27, startTime: '2026-12-01T20:00:00Z', endTime: '2026-12-01T22:00:00Z', filter: 'Astro' });
    PlannedSessions.update(b.id, { exposureSec: 60, gain: 60, telescopeId: profileId });
    blockIds.push(b.id);
  });

  const input = () => ({ night: '2026-12-01', telescopeId: profileId, sessionIds: blockIds });

  it('lists the DWARF profiles with what the model accepts', () => {
    const list = listDwarfTelescopes();
    expect(list).toEqual([expect.objectContaining({ id: profileId, modelLabel: 'DWARF 3', host: '192.0.2.10', filters: ['VIS', 'Astro', 'HO'] })]);
    expect(list[0].gains[0]).toBe(40);
    expect(list[0].gains.at(-1)).toBe(240);
  });

  it('previews without contacting the telescope', () => {
    const p = previewExport(input(), { now: () => NOW });
    expect(p.errors).toEqual([]);
    expect(p.tasks).toHaveLength(1);
    expect(p.telescope.id).toBe(profileId);
  });

  it('sets clock, time zone and location, then syncs, and marks the blocks', async () => {
    const dwarf = fakeDwarf(cmd => (cmd === Cmd.SYNC_SHOOTING_SCHEDULE ? syncReply(0) : ok()));
    const r = await exportToDwarf(input(), { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW });
    expect(r.status).toBe('sent');
    expect(dwarf.sent.map(s => s.cmd)).toEqual([Cmd.SYSTEM_SET_TIME, Cmd.SYSTEM_SET_TIME_ZONE, Cmd.SYSTEM_SET_LOCATION, Cmd.GET_ALL_SHOOTING_SCHEDULE, Cmd.SYNC_SHOOTING_SCHEDULE]);
    const sync = dwarf.sent[4];
    expect(sync.moduleId).toBe(Module.SHOOTING_SCHEDULE);
    const sched = decodeShootingSchedule(new ProtoReader(sync.data).repeated(1)[0]);
    // 2 is the DWARF 3's field-confirmed schedule device id.
    expect(sched).toMatchObject({ deviceId: 2, state: 1 });
    expect(new ProtoReader(dwarf.sent[1].data).string(1)).toBe('Europe/Madrid');
    const row = PlannedSessions.getById(blockIds[0])!;
    expect(row).toMatchObject({ telescopeId: profileId, dwarfScheduleId: sched.scheduleId });
    expect(row.dwarfExportHash).toBe(r.status === 'sent' ? r.preview.tasks[0].hash : null);
  });

  it('leaves a block planned for another telescope alone, and takes an unassigned one', async () => {
    const seestar = createProfile({ name: 'Seestar', model: 'SeeStar S50', kind: 'seestar-s50', hostname: '192.0.2.12', autoImportEnabled: false }).id;
    const later = { startTime: '2026-12-01T22:00:00Z', endTime: '2026-12-01T23:00:00Z' };
    const other = PlannedSessions.create({ objectId: 'M1', objectName: 'M1', ra: 5.57, dec: 22.01, ...later, filter: 'Astro', telescopeId: seestar });
    const free = PlannedSessions.create({ objectId: 'M33', objectName: 'M33', ra: 1.56, dec: 30.66, ...later, filter: 'Astro' });
    for (const id of [other.id, free.id]) PlannedSessions.update(id, { exposureSec: 60, gain: 60 });
    const dwarf = fakeDwarf(cmd => (cmd === Cmd.SYNC_SHOOTING_SCHEDULE ? syncReply(0) : ok()));
    const r = await exportToDwarf({ ...input(), sessionIds: [...blockIds, other.id, free.id] }, { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW });
    expect(r.status).toBe('sent');
    const sched = decodeShootingSchedule(new ProtoReader(dwarf.sent.at(-1)!.data).repeated(1)[0]);
    expect(sched.shootingTasks).toHaveLength(2);
    expect(PlannedSessions.getById(other.id)).toMatchObject({ telescopeId: seestar, dwarfScheduleId: null, dwarfExportHash: null });
    expect(PlannedSessions.getById(free.id)).toMatchObject({ telescopeId: profileId, dwarfScheduleId: sched.scheduleId });
  });

  it('tries the other device id when the DWARF answers -16300', async () => {
    const ids: number[] = [];
    const dwarf = fakeDwarf((cmd, data) => {
      if (cmd !== Cmd.SYNC_SHOOTING_SCHEDULE) return ok();
      const id = decodeShootingSchedule(new ProtoReader(data).repeated(1)[0]).deviceId;
      ids.push(id);
      return syncReply(id === 3 ? 0 : ScheduleErrorCode.DEVICE_ID_NOT_MATCH);
    });
    const r = await exportToDwarf(input(), { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW });
    expect(r).toMatchObject({ status: 'sent', deviceId: 3 });
    expect(ids.slice(0, 2)).toEqual([2, 3]);
  });

  it('reports a time conflict and replaces only when asked', async () => {
    const responder: Responder = cmd => {
      if (cmd === Cmd.SYNC_SHOOTING_SCHEDULE) return syncReply(ScheduleErrorCode.TIME_CONFLICT, ['other.Android'], true);
      if (cmd === Cmd.REPLACE_SHOOTING_SCHEDULE) return new ProtoWriter().int(3, 0).finish();
      return ok();
    };
    const first = await exportToDwarf(input(), { WebSocketImpl: fakeDwarf(responder).WebSocketImpl, now: () => NOW });
    expect(first).toMatchObject({ status: 'conflict', conflictScheduleIds: ['other.Android'], canReplace: true });
    expect(PlannedSessions.getById(blockIds[0])!.dwarfScheduleId).toBeNull();

    const dwarf = fakeDwarf(responder);
    const second = await exportToDwarf({ ...input(), replace: true }, { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW });
    expect(second.status).toBe('sent');
    expect(dwarf.sent.map(s => s.cmd)).toContain(Cmd.REPLACE_SHOOTING_SCHEDULE);
  });

  it('returns the device code when the DWARF refuses', async () => {
    const dwarf = fakeDwarf(cmd => (cmd === Cmd.SYNC_SHOOTING_SCHEDULE ? syncReply(ScheduleErrorCode.DEVICE_BUSY) : ok()));
    const r = await exportToDwarf(input(), { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW });
    expect(r).toMatchObject({ status: 'refused', deviceCode: -16309 });
  });

  it('does not connect when the schedule has errors', async () => {
    PlannedSessions.update(blockIds[0], { exposureSec: 20 });
    const dwarf = fakeDwarf(() => ok());
    const r = await exportToDwarf(input(), { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW });
    expect(r.status).toBe('invalid');
    expect(dwarf.sent).toEqual([]);
  });

  it('reports an unreachable telescope', async () => {
    const dwarf = fakeDwarf(() => ok(), { refuse: true });
    await expect(exportToDwarf(input(), { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW }))
      .rejects.toMatchObject({ name: 'DwarfExportError', code: 'unreachable' });
  });

  it('says so when another client holds the DWARF', async () => {
    const dwarf = fakeDwarf(() => null, { occupied: true });
    await expect(exportToDwarf(input(), { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW }))
      .rejects.toMatchObject({ name: 'DwarfExportError', code: 'occupied' });
  });

  it('refuses a profile that is not a DWARF', () => {
    const seestar = createProfile({ name: 'S50', model: 'SeeStar S50', autoImportEnabled: false }).id;
    expect(() => previewExport({ ...input(), telescopeId: seestar })).toThrow(DwarfExportError);
  });

  it('lists and deletes schedules on the device', async () => {
    const built = build([block()]);
    const msg = toScheduleMsg(built, 3, 1_764_612_000);
    const all = new ProtoWriter().message(1, encodeShootingSchedule(msg)).finish();
    const list = await listDeviceSchedules(profileId, { WebSocketImpl: fakeDwarf(() => all).WebSocketImpl });
    expect(list).toEqual([expect.objectContaining({ scheduleId: msg.scheduleId, fromNebulis: true, tasks: [expect.objectContaining({ name: 'M31' })] })]);
    // Each task reads back with the settings the planner shows.
    const [t0] = built.tasks;
    expect(list[0].tasks[0]).toMatchObject({ filter: t0.filter!.label, exposureSec: t0.exposure.sec, gain: t0.gain, count: t0.count });

    PlannedSessions.markExported([{ id: blockIds[0], hash: 'h' }], profileId, msg.scheduleId);
    const del = fakeDwarf(cmd => (cmd === Cmd.DELETE_SHOOTING_SCHEDULE ? new ProtoWriter().string(1, msg.scheduleId).finish() : all));
    const r = await deleteDeviceSchedule(profileId, msg.scheduleId, {}, { WebSocketImpl: del.WebSocketImpl });
    expect(r.blocksRemoved).toBe(0);
    expect(del.sent.map(s => s.cmd)).toEqual([Cmd.GET_ALL_SHOOTING_SCHEDULE, Cmd.DELETE_SHOOTING_SCHEDULE]);
    expect(PlannedSessions.getById(blockIds[0])!.dwarfScheduleId).toBeNull();
  });

  it('loads a schedule it sent back into the planner, as that night\'s blocks', async () => {
    const preview = previewExport(input(), { now: () => NOW });
    const msg = toScheduleMsg(preview, 2, Math.floor(NOW / 1000));
    const all = new ProtoWriter().message(1, encodeShootingSchedule(msg)).finish();
    // Since sending: the block was changed, another was added, and a block of
    // another telescope shares the night.
    PlannedSessions.update(blockIds[0], { gain: 120, filter: 'HO' });
    const extra = PlannedSessions.create({ objectId: 'M33', objectName: 'M33', ra: 1.56, dec: 30.66, startTime: '2026-12-01T23:00:00Z', endTime: '2026-12-02T01:00:00Z', telescopeId: profileId });
    const otherScope = createProfile({ name: 'Other', model: 'Dwarf 3', kind: 'dwarf-3', hostname: '192.0.2.11', autoImportEnabled: false }).id;
    const other = PlannedSessions.create({ objectId: 'M1', objectName: 'M1', ra: 5.57, dec: 22.01, startTime: '2026-12-01T23:00:00Z', endTime: '2026-12-02T01:00:00Z', telescopeId: otherScope });

    const unassigned = PlannedSessions.create({ objectId: 'M42', objectName: 'M42', ra: 5.59, dec: -5.39, startTime: '2026-12-02T01:00:00Z', endTime: '2026-12-02T02:00:00Z' });

    const r = await loadDeviceSchedule(profileId, msg.scheduleId, { WebSocketImpl: fakeDwarf(() => all).WebSocketImpl, now: () => NOW });
    expect(r).toEqual({ night: '2026-12-01', created: 0, updated: 1, removed: 1 });
    expect(PlannedSessions.getById(blockIds[0])).toMatchObject({ gain: 60, filter: 'Astro', exposureSec: 60, dwarfScheduleId: msg.scheduleId });
    expect(PlannedSessions.getById(extra.id)).toBeUndefined();
    expect(PlannedSessions.getById(other.id)).toBeDefined();
    expect(PlannedSessions.getById(unassigned.id)).toMatchObject({ telescopeId: null, dwarfScheduleId: null });
    // Back as it was sent: the preview sees no change.
    expect(PlannedSessions.getById(blockIds[0])!.dwarfExportHash).toBe(preview.tasks[0].hash);
  });

  it('loads a schedule made in the DWARFLAB app as new blocks', async () => {
    PlannedSessions.remove(blockIds[0]);
    const start = Math.floor(Date.parse('2026-12-01T19:00:00Z') / 1000);
    const params = JSON.stringify({
      name: 'Heart Nebula', wellknownName: 'IC 1805', ra: 2.5449, dec: 61.4569, startTime: start, endTime: start + 5400,
      shutterIndex: 162, shutterName: '60', gainIndex: 80, gainName: '80', count: 90, filterModeIndex: 2, filterModeName: 'Duo-Band Filter',
    });
    const msg = {
      scheduleId: 'heart.Android', scheduleName: 'Heart', deviceId: 2, startTime: start, endTime: start + 5400,
      createdTime: start, updatedTime: start, state: 1, lock: 0, password: '', paramMode: 0, paramVersion: 1, params: '{}', scheduleTime: start,
      shootingTasks: [{ scheduleId: 'heart.Android', params, scheduleTaskId: 'x1', paramMode: 0, paramVersion: 1, createFrom: 0 }],
    };
    const all = new ProtoWriter().message(1, encodeShootingSchedule(msg)).finish();
    const r = await loadDeviceSchedule(profileId, 'heart.Android', { WebSocketImpl: fakeDwarf(() => all).WebSocketImpl, now: () => NOW });
    expect(r).toEqual({ night: '2026-12-01', created: 1, updated: 0, removed: 0 });
    const [b] = PlannedSessions.getAll();
    expect(b).toMatchObject({
      objectId: 'IC1805', objectName: 'Heart Nebula', telescopeId: profileId, filter: 'HO', filterBand: 'narrowband',
      exposureSec: 60, gain: 80, startTime: '2026-12-01T19:00:00.000Z', dwarfScheduleId: null,
    });
  });

  it('says so when the schedule is no longer on the DWARF', async () => {
    const empty = new ProtoWriter().int(2, 0).finish();
    await expect(loadDeviceSchedule(profileId, 'gone.Nebulis', { WebSocketImpl: fakeDwarf(() => empty).WebSocketImpl }))
      .rejects.toMatchObject({ name: 'DwarfExportError', code: 'not-found' });
  });

  it('deletes the stored copy before sending the same schedule again', async () => {
    const id = previewExport(input(), { now: () => NOW }).scheduleId;
    const stored = toScheduleMsg(previewExport(input(), { now: () => NOW }), 2, 1);
    const all = new ProtoWriter().message(1, encodeShootingSchedule(stored)).finish();
    PlannedSessions.markExported([{ id: blockIds[0], hash: 'old' }], profileId, id);
    const dwarf = fakeDwarf(cmd => {
      if (cmd === Cmd.GET_ALL_SHOOTING_SCHEDULE) return all;
      if (cmd === Cmd.DELETE_SHOOTING_SCHEDULE) return new ProtoWriter().string(1, id).finish();
      if (cmd === Cmd.SYNC_SHOOTING_SCHEDULE) return syncReply(0);
      return ok();
    });
    const r = await exportToDwarf(input(), { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW });
    expect(r.status).toBe('sent');
    expect(dwarf.sent.map(s => s.cmd).slice(3)).toEqual([Cmd.GET_ALL_SHOOTING_SCHEDULE, Cmd.DELETE_SHOOTING_SCHEDULE, Cmd.SYNC_SHOOTING_SCHEDULE]);
    expect(new ProtoReader(dwarf.sent[4].data).string(1)).toBe(id);
    expect(PlannedSessions.getById(blockIds[0])!.dwarfExportHash).not.toBe('old');
  });

  it('does not touch a schedule the DWARF is shooting', async () => {
    const stored = { ...toScheduleMsg(previewExport(input(), { now: () => NOW }), 2, 1), state: 2 };
    const all = new ProtoWriter().message(1, encodeShootingSchedule(stored)).finish();
    const dwarf = fakeDwarf(cmd => (cmd === Cmd.GET_ALL_SHOOTING_SCHEDULE ? all : ok()));
    const r = await exportToDwarf(input(), { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW });
    expect(r).toMatchObject({ status: 'refused', deviceCode: ScheduleErrorCode.SHOOTING });
    expect(dwarf.sent.map(s => s.cmd)).not.toContain(Cmd.DELETE_SHOOTING_SCHEDULE);
    expect(dwarf.sent.map(s => s.cmd)).not.toContain(Cmd.SYNC_SHOOTING_SCHEDULE);
  });

  describe('sending again when the DWARF already holds the night', () => {
    /** A DWARF that holds `schedules`, deletes and stores them like the real one, and answers each new sync with `onSync`. */
    function holding(onSync: (schedule: ReturnType<typeof decodeShootingSchedule>) => Buffer, opts: { refuseRestore?: boolean } = {}) {
      const old = toScheduleMsg(previewExport(input(), { now: () => NOW }), 2, 1);
      const schedules = new Map([[old.scheduleId, old]]);
      PlannedSessions.markExported([{ id: blockIds[0], hash: 'old' }], profileId, old.scheduleId);
      // What the night becomes: the same block with another gain.
      PlannedSessions.update(blockIds[0], { gain: 120 });
      const dwarf = fakeDwarf((cmd, data) => {
        if (cmd === Cmd.GET_ALL_SHOOTING_SCHEDULE) {
          const w = new ProtoWriter();
          for (const s of schedules.values()) w.message(1, encodeShootingSchedule(s));
          return w.finish();
        }
        if (cmd === Cmd.DELETE_SHOOTING_SCHEDULE) {
          const id = new ProtoReader(data).string(1);
          schedules.delete(id);
          return new ProtoWriter().string(1, id).finish();
        }
        if (cmd === Cmd.SYNC_SHOOTING_SCHEDULE) {
          const s = decodeShootingSchedule(new ProtoReader(data).repeated(1)[0]);
          if (s.shootingTasks[0].params === old.shootingTasks[0].params) {
            if (opts.refuseRestore) return syncReply(ScheduleErrorCode.DEVICE_BUSY);
            schedules.set(s.scheduleId, s);
            return syncReply(0);
          }
          return onSync(s);
        }
        return ok();
      });
      const send = () => exportToDwarf(input(), { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW });
      const held = () => [...schedules.values()].map(s => s.shootingTasks.map(t => t.params));
      return { send, held, schedules, oldParams: [old.shootingTasks.map(t => t.params)] };
    }

    it('puts the old schedule back after a time conflict', async () => {
      const d = holding(() => syncReply(ScheduleErrorCode.TIME_CONFLICT, ['other.Android'], true));
      expect(await d.send()).toMatchObject({ status: 'conflict' });
      expect(d.held()).toEqual(d.oldParams);
      expect(PlannedSessions.getById(blockIds[0])!.dwarfExportHash).toBe('old');
    });

    it('puts the old schedule back when the new one is refused', async () => {
      const d = holding(() => syncReply(ScheduleErrorCode.DEVICE_BUSY));
      expect(await d.send()).toMatchObject({ status: 'refused', deviceCode: -16309 });
      expect(d.held()).toEqual(d.oldParams);
    });

    it('puts the old schedule back when the connection drops', async () => {
      const d = holding(() => DROP);
      await expect(d.send()).rejects.toMatchObject({ code: 'unreachable' });
      expect(d.held()).toEqual(d.oldParams);
    });

    it('counts as sent when the DWARF stored the new one and only the answer was lost', async () => {
      const d = holding(s => { d.schedules.set(s.scheduleId, s); return DROP; });
      expect(await d.send()).toMatchObject({ status: 'sent' });
      expect(PlannedSessions.getById(blockIds[0])!.dwarfExportHash).not.toBe('old');
    });

    it('says the old plan is gone when it cannot be put back, and clears its sent mark', async () => {
      const d = holding(() => syncReply(ScheduleErrorCode.DEVICE_BUSY), { refuseRestore: true });
      expect(await d.send()).toMatchObject({ status: 'refused', previousLost: true });
      expect(d.held()).toEqual([]);
      expect(PlannedSessions.getById(blockIds[0])!.dwarfScheduleId).toBeNull();
    });
  });

  describe('removing the blocks of a deleted schedule', () => {
    const scheduleId = () => scheduleIdFor('2026-12-01', profileId);
    const blockAt = (startTime: string, endTime: string, telescopeId: string, sentIn: string | null) => {
      const b = PlannedSessions.create({ objectId: 'M33', objectName: 'M33', ra: 1.56, dec: 30.66, startTime, endTime, telescopeId });
      if (sentIn) PlannedSessions.markExported([{ id: b.id, hash: 'h' }], telescopeId, sentIn);
      return b.id;
    };
    const remove = (code = 0) => deleteDeviceSchedule(profileId, scheduleId(), { removeBlocks: true }, {
      // The service reads the stored schedules first, to refuse one that is being shot.
      WebSocketImpl: fakeDwarf(cmd => (cmd === Cmd.GET_ALL_SHOOTING_SCHEDULE ? ok() : new ProtoWriter().string(1, scheduleId()).int(2, code).finish())).WebSocketImpl,
      now: () => NOW,
    });

    it('removes those that have not started, past midnight included, and keeps the rest', async () => {
      PlannedSessions.markExported([{ id: blockIds[0], hash: 'h' }], profileId, scheduleId());
      const afterMidnight = blockAt('2026-12-02T01:00:00Z', '2026-12-02T02:00:00Z', profileId, scheduleId());
      const started = blockAt('2026-12-01T17:30:00Z', '2026-12-01T19:00:00Z', profileId, scheduleId());
      const movedToNextNight = blockAt('2026-12-02T20:00:00Z', '2026-12-02T21:00:00Z', profileId, scheduleId());
      const neverSent = blockAt('2026-12-01T23:00:00Z', '2026-12-02T00:00:00Z', profileId, null);

      expect(await remove()).toEqual({ blocksRemoved: 2 });
      expect(PlannedSessions.getById(blockIds[0])).toBeUndefined();
      expect(PlannedSessions.getById(afterMidnight)).toBeUndefined();
      for (const id of [started, movedToNextNight, neverSent]) {
        expect(PlannedSessions.getById(id)).toMatchObject({ dwarfScheduleId: null });
      }
    });

    it('keeps them all when the DWARF refuses to delete', async () => {
      PlannedSessions.markExported([{ id: blockIds[0], hash: 'h' }], profileId, scheduleId());
      await expect(remove(-1)).rejects.toMatchObject({ code: 'device-error' });
      expect(PlannedSessions.getById(blockIds[0])).toMatchObject({ dwarfScheduleId: scheduleId() });
    });
  });

  it('refuses to delete a schedule that started shooting after the list was read', async () => {
    const stored = { ...toScheduleMsg(previewExport(input(), { now: () => NOW }), 2, 1), state: 2 };
    const all = new ProtoWriter().message(1, encodeShootingSchedule(stored)).finish();
    const dwarf = fakeDwarf(cmd => (cmd === Cmd.GET_ALL_SHOOTING_SCHEDULE ? all : ok()));
    await expect(deleteDeviceSchedule(profileId, stored.scheduleId, {}, { WebSocketImpl: dwarf.WebSocketImpl }))
      .rejects.toMatchObject({ code: 'device-error', deviceCode: ScheduleErrorCode.SHOOTING });
    expect(dwarf.sent.map(s => s.cmd)).not.toContain(Cmd.DELETE_SHOOTING_SCHEDULE);
  });

  describe('a block with no capture settings', () => {
    const defaults = { exposureSec: 30, gain: 80 };
    let bare: number;
    beforeEach(() => {
      bare = PlannedSessions.create({ objectId: 'M42', objectName: 'M42', ra: 5.59, dec: -5.39, startTime: '2026-12-01T22:00:00Z', endTime: '2026-12-01T23:00:00Z' }).id;
    });
    const bareInput = () => ({ ...input(), sessionIds: [bare], defaults });

    it('is previewed with the defaults and left untouched', () => {
      const before = PlannedSessions.getById(bare);
      const p = previewExport(bareInput(), { now: () => NOW });
      expect(p.errors).toEqual([]);
      expect(p.tasks[0]).toMatchObject({ gain: 80, exposure: { sec: 30 } });
      expect(PlannedSessions.getById(bare)).toEqual(before);
    });

    it('is left untouched by a send that does not go through', async () => {
      const before = PlannedSessions.getById(bare);
      const dwarf = fakeDwarf(cmd => (cmd === Cmd.SYNC_SHOOTING_SCHEDULE ? syncReply(ScheduleErrorCode.TIME_CONFLICT, ['x'], true) : ok()));
      expect(await exportToDwarf(bareInput(), { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW })).toMatchObject({ status: 'conflict' });
      expect(PlannedSessions.getById(bare)).toEqual(before);
    });

    it('takes the exposure and gain it was sent with, and never a filter or band', async () => {
      const dwarf = fakeDwarf(cmd => (cmd === Cmd.SYNC_SHOOTING_SCHEDULE ? syncReply(0) : ok()));
      expect(await exportToDwarf(bareInput(), { WebSocketImpl: dwarf.WebSocketImpl, now: () => NOW })).toMatchObject({ status: 'sent' });
      expect(PlannedSessions.getById(bare)).toMatchObject({ telescopeId: profileId, exposureSec: 30, gain: 80, filter: null, filterBand: null });
    });
  });

  it('keeps a block planned for another telescope out of a Seestar run', () => {
    const seestar = createProfile({ name: 'Seestar', model: 'SeeStar S50', kind: 'seestar-s50', hostname: '192.0.2.12', autoImportEnabled: false }).id;
    const at = { startTime: '2026-12-01T23:00:00Z', endTime: '2026-12-02T00:00:00Z', ra: 1, dec: 1 };
    const free = PlannedSessions.create({ objectId: 'M33', objectName: 'M33', ...at }).id;
    const own = PlannedSessions.create({ objectId: 'M1', objectName: 'M1', ...at, telescopeId: seestar }).id;
    const orphan = PlannedSessions.create({ objectId: 'M45', objectName: 'M45', ...at, telescopeId: 'deleted-profile' }).id;
    // blockIds[0] belongs to the DWARF; a block whose telescope was deleted is anyone's again.
    expect(PlannedSessions.idsRunnableOn([blockIds[0], free, own, orphan], seestar)).toEqual([free, own, orphan]);
  });

  describe('loading what a DWARF answers', () => {
    const start = Math.floor(Date.parse('2026-12-01T19:00:00Z') / 1000);
    const good = { name: 'Heart', wellknownName: 'IC 1805', ra: 2.5, dec: 61, startTime: start, endTime: start + 3600, shutterIndex: 162, gainIndex: 80 };
    const holdingTasks = (tasks: object[]) => fakeDwarf(() => new ProtoWriter().message(1, encodeShootingSchedule({
      scheduleId: 'x.Android', scheduleName: 'x', deviceId: 2, startTime: start, endTime: start + 3600,
      createdTime: start, updatedTime: start, state: 1, lock: 0, password: '', paramMode: 0, paramVersion: 1, params: '{}', scheduleTime: start,
      shootingTasks: tasks.map((t, i) => ({ scheduleId: 'x.Android', params: JSON.stringify(t), scheduleTaskId: `t${i}`, paramMode: 0, paramVersion: 1, createFrom: 0 })),
    })).finish());

    it.each([
      ['a right ascension out of range', [good, { ...good, ra: 99 }]],
      ['a declination out of range', [good, { ...good, dec: -120 }]],
      ['an end before the start', [good, { ...good, endTime: start - 60 }]],
      ['a time no date can hold', [good, { ...good, startTime: 9e15, endTime: 9e15 + 60 }]],
      ['a task with no position', [good, { name: 'nowhere', startTime: start, endTime: start + 60 }]],
      ['far too many tasks', Array.from({ length: 201 }, () => good)],
    ])('refuses %s and leaves the planner as it was', async (_what, tasks) => {
      const before = PlannedSessions.getAll();
      await expect(loadDeviceSchedule(profileId, 'x.Android', { WebSocketImpl: holdingTasks(tasks).WebSocketImpl, now: () => NOW }))
        .rejects.toMatchObject({ name: 'DwarfExportError', code: 'device-error' });
      expect(PlannedSessions.getAll()).toEqual(before);
    });
  });

  it('decodes a sync reply with conflicts', () => {
    expect(decodeSyncReply(syncReply(-16302, ['a', 'b'], true))).toMatchObject({ code: -16302, timeConflictScheduleIds: ['a', 'b'], canReplace: true });
    expect(encodeScheduleRequest(toScheduleMsg(build([block()]), 3, 1)).length).toBeGreaterThan(100);
  });
});
