/**
 * The DWARF's live video (server/lib/dwarfSchedule/liveView.ts): which stream each camera reads, one reader per stream, and the same
 * refusals as the schedule calls for a telescope that is not a DWARF or has no address. ffmpeg is not run: the reader is replaced.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-dwarflive-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

const readers = vi.hoisted(() => ({ urls: [] as string[], frame: null as Buffer | null, error: null as string | null }));
vi.mock('../../server/lib/liveStack/rtspFrames.js', () => ({
  RtspFrameReader: class {
    error: string | null = null;
    constructor(readonly url: string) { readers.urls.push(url); }
    latest() { this.error = readers.error; return readers.frame; }
  },
}));

import fs from 'fs';
import db from '../../server/lib/db';
import { createProfile } from '../../server/lib/telescopes';
import { dwarfRtspUrl, latestDwarfFrame } from '../../server/lib/dwarfSchedule/liveView';
import { DwarfExportError } from '../../server/lib/dwarfSchedule/service';

afterAll(() => {
  db.close();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('DWARF live video', () => {
  beforeEach(() => {
    readers.frame = null;
    readers.error = null;
  });

  it('reads the telephoto from ch0 and the wide angle from ch1, on port 554', () => {
    expect(dwarfRtspUrl('192.0.2.20', 'tele')).toBe('rtsp://192.0.2.20:554/ch0/stream0');
    expect(dwarfRtspUrl('192.0.2.20', 'wide')).toBe('rtsp://192.0.2.20:554/ch1/stream0');
  });

  it('keeps one reader per stream and hands back its newest picture', () => {
    const id = createProfile({ name: 'Live DWARF', model: 'Dwarf 3', kind: 'dwarf-3', hostname: '192.0.2.21', autoImportEnabled: false }).id;
    expect(latestDwarfFrame(id, 'tele')).toEqual({ jpeg: null, error: null });
    readers.frame = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    expect(latestDwarfFrame(id, 'tele').jpeg).toEqual(readers.frame);
    latestDwarfFrame(id, 'wide');
    expect(readers.urls.filter(u => u.includes('192.0.2.21'))).toEqual([
      'rtsp://192.0.2.21:554/ch0/stream0',
      'rtsp://192.0.2.21:554/ch1/stream0',
    ]);
  });

  it('passes on why a stream gives no picture', () => {
    const id = createProfile({ name: 'Off DWARF', model: 'Dwarf 3', kind: 'dwarf-3', hostname: '192.0.2.22', autoImportEnabled: false }).id;
    readers.error = 'The telescope\'s video stream ended.';
    expect(latestDwarfFrame(id, 'tele')).toEqual({ jpeg: null, error: 'The telescope\'s video stream ended.' });
  });

  it('refuses a telescope that is not a DWARF, or a DWARF with no address', () => {
    const seestar = createProfile({ name: 'S50', model: 'SeeStar S50', kind: 'seestar-s50', hostname: '192.0.2.23', autoImportEnabled: false }).id;
    expect(() => latestDwarfFrame(seestar, 'tele')).toThrow(DwarfExportError);
    const noHost = createProfile({ name: 'No address', model: 'Dwarf 3', kind: 'dwarf-3', autoImportEnabled: false }).id;
    try {
      latestDwarfFrame(noHost, 'tele');
      expect.unreachable();
    } catch (err) {
      expect((err as DwarfExportError).code).toBe('no-host');
    }
  });
});
