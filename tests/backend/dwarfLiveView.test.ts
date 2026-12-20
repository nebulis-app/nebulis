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

const readers = vi.hoisted(() => ({ urls: [] as string[], silences: [] as (number | undefined)[], frame: null as Buffer | null, error: null as string | null }));
vi.mock('../../server/lib/liveStack/rtspFrames.js', () => ({
  RtspFrameReader: class {
    error: string | null = null;
    constructor(readonly url: string, silenceMs?: number) { readers.urls.push(url); readers.silences.push(silenceMs); }
    latest() { this.error = readers.error; return readers.frame; }
  },
}));

import fs from 'fs';
import sharp from 'sharp';
import db from '../../server/lib/db';
import { createProfile } from '../../server/lib/telescopes';
import { brightenDwarfFrame, dwarfLiveFrame, dwarfRtspUrl, latestDwarfFrame } from '../../server/lib/dwarfSchedule/liveView';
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
    // A DWARF shooting 30 to 120 s frames sends one picture per exposure: the reader must not drop the stream after 10 s.
    expect(readers.silences.at(-1)).toBeGreaterThanOrEqual(150_000);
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

  describe('brightened', () => {
    /** A night frame: sky at 2 to 6 of 255 with random noise, and a bright patch (a galaxy core) big enough to set the white point. */
    const nightFrame = async () => {
      const w = 320, h = 180, raw = Buffer.alloc(w * h * 3);
      let seed = 7;
      const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % 5; };
      for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) raw[i * 3 + c] = 2 + noise();
      for (let y = 75; y < 105; y++) for (let x = 145; x < 175; x++) raw.fill(200, (y * w + x) * 3, (y * w + x) * 3 + 3);
      return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
    };
    const meanOf = async (jpeg: Buffer) => (await sharp(jpeg).stats()).channels.slice(0, 3).reduce((a, c) => a + c.mean, 0) / 3;
    /** The sky's mean brightness, from a corner away from the bright patch. */
    const skyOf = async (jpeg: Buffer) => meanOf(await sharp(jpeg).extract({ left: 0, top: 0, width: 80, height: 50 }).toBuffer());

    it('lifts a nearly black sky to a visible gray, and keeps the star brighter', async () => {
      const frame = await nightFrame();
      const out = await brightenDwarfFrame('test:sky', frame);
      expect(await skyOf(frame)).toBeLessThan(10);
      expect(await skyOf(out)).toBeGreaterThan(await skyOf(frame) + 5);
      const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
      const at = (x: number, y: number) => data[(y * info.width + x) * info.channels];
      expect(at(160, 90)).toBeGreaterThan(at(20, 20));
    });

    it('stretches each new frame once, however often it is asked', async () => {
      const frame = await nightFrame();
      const first = brightenDwarfFrame('test:cache', frame);
      expect(brightenDwarfFrame('test:cache', frame)).toBe(first);
      const next = Buffer.from(frame);
      expect(brightenDwarfFrame('test:cache', next)).not.toBe(first);
    });

    it('is asked for by the route only with brighten', async () => {
      const id = createProfile({ name: 'Bright DWARF', model: 'Dwarf 3', kind: 'dwarf-3', hostname: '192.0.2.24', autoImportEnabled: false }).id;
      readers.frame = await nightFrame();
      expect((await dwarfLiveFrame(id, 'tele', false)).jpeg).toBe(readers.frame);
      const bright = (await dwarfLiveFrame(id, 'tele', true)).jpeg;
      expect(bright).not.toBe(readers.frame);
      expect(await skyOf(bright!)).toBeGreaterThan(await skyOf(readers.frame) + 5);
    });
  });
});
