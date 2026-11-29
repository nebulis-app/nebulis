import { describe, expect, it } from 'vitest';
import { JpegSplitter, rtspUrlFor } from '../../server/lib/liveStack/rtspFrames.js';
import { isVideoStage } from '../../server/lib/liveStack/session.js';
import type { ScopeTelemetry } from '../../server/lib/seestar/telemetry.js';

const jpeg = (fill: number, size = 40): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(size, fill), Buffer.from([0xff, 0xd9])]);

describe('JpegSplitter', () => {
  it('returns a whole picture once its end arrives, across chunks', () => {
    const splitter = new JpegSplitter();
    const one = jpeg(1);
    expect(splitter.push(one.subarray(0, 10))).toBeNull();
    expect(splitter.push(one.subarray(10, 30))).toBeNull();
    expect(splitter.push(one.subarray(30))).toEqual(one);
  });

  it('keeps only the newest of several pictures in one chunk, and holds the start of the next', () => {
    const splitter = new JpegSplitter();
    const [a, b, c] = [jpeg(1), jpeg(2), jpeg(3)];
    expect(splitter.push(Buffer.concat([a, b, c.subarray(0, 5)]))).toEqual(b);
    expect(splitter.push(c.subarray(5))).toEqual(c);
  });

  it('skips bytes before a picture starts', () => {
    const splitter = new JpegSplitter();
    expect(splitter.push(Buffer.concat([Buffer.from('noise'), jpeg(7)]))).toEqual(jpeg(7));
  });

  it('treats stuffed FF bytes inside the data as data', () => {
    const splitter = new JpegSplitter();
    const stuffed = Buffer.concat([Buffer.from([0xff, 0xd8, 0x10, 0xff, 0x00, 0x20]), Buffer.from([0xff, 0xd9])]);
    expect(splitter.push(stuffed)).toEqual(stuffed);
  });
});

describe('the video stage', () => {
  const telemetry = (stages: string[], second?: string[]) => ({
    activity: { stages, secondView: second ? { mode: 'solar_sys', state: 'working', stages: second, fields: {} } : undefined },
  }) as unknown as ScopeTelemetry;

  it('is the RTSP stage on the main view or the second one', () => {
    expect(isVideoStage(telemetry(['RTSP']))).toBe(true);
    expect(isVideoStage(telemetry([], ['RTSP']))).toBe(true);
    expect(isVideoStage(telemetry(['AutoGoto']))).toBe(false);
    expect(isVideoStage(telemetry(['Stack'], ['Stack']))).toBe(false);
  });

  it('reads the stream the Seestar serves on port 4554', () => {
    expect(rtspUrlFor('192.168.1.5')).toBe('rtsp://192.168.1.5:4554/stream');
    expect(rtspUrlFor('192.168.1.5', 'wide')).toBe('rtsp://192.168.1.5:4555/stream');
  });
});
