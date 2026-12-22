/** How ffmpeg reads a telescope's video (server/lib/liveStack/rtspFrames.ts): by the stream's clock, or by arrival for a DWARF. */
import { describe, it, expect } from 'vitest';
import { ffmpegArgs } from '../../server/lib/liveStack/rtspFrames';

describe('ffmpegArgs', () => {
  it('picks five frames a second by the stream clock', () => {
    const args = ffmpegArgs('rtsp://192.0.2.1:4554/stream', 10_000, false);
    expect(args[args.indexOf('-vf') + 1]).toBe('fps=5');
    expect(args).not.toContain('-use_wallclock_as_timestamps');
    expect(args[args.indexOf('-timeout') + 1]).toBe('10000000');
  });

  it('times frames by their arrival when the stream clock cannot be trusted, and never holds one back', () => {
    const args = ffmpegArgs('rtsp://192.0.2.1:554/ch0/stream0', 180_000, true);
    const input = args.indexOf('-i');
    // An input option: after -i it would apply to the output.
    expect(args.indexOf('-use_wallclock_as_timestamps')).toBeGreaterThan(-1);
    expect(args.indexOf('-use_wallclock_as_timestamps')).toBeLessThan(input);
    expect(args.join(' ')).not.toContain('fps=5');
    expect(args[args.indexOf('-vf') + 1]).toContain('gte(t-prev_selected_t,0.2)');
    expect(args[args.indexOf('-fps_mode') + 1]).toBe('passthrough');
  });
});
