import { afterEach, describe, expect, it } from 'vitest';
import { captureClock, parseCaptureTime } from '../../src/lib/captureTime';

const REAL_TZ = process.env.TZ;
afterEach(() => { process.env.TZ = REAL_TZ; });

describe('parseCaptureTime', () => {
  it('is the same instant whatever zone the viewer is in', () => {
    for (const tz of ['America/Chicago', 'UTC', 'Asia/Kolkata', 'Pacific/Auckland']) {
      process.env.TZ = tz;
      // 22:41:30 in Arizona, which keeps UTC-7 all year.
      expect(parseCaptureTime('20261121-224130', 'America/Phoenix')?.toISOString()).toBe('2026-11-22T05:41:30.000Z');
    }
  });

  it('follows the summer time of the site', () => {
    expect(parseCaptureTime('20260701-230000', 'America/Chicago')?.toISOString()).toBe('2026-07-02T04:00:00.000Z');
    expect(parseCaptureTime('20261201-230000', 'America/Chicago')?.toISOString()).toBe('2026-12-02T05:00:00.000Z');
  });

  it('takes a stamp without seconds, and an ISO instant as it is', () => {
    expect(parseCaptureTime('20261121-2241', 'America/Phoenix')?.toISOString()).toBe('2026-11-22T05:41:00.000Z');
    expect(parseCaptureTime('2026-11-22T05:41:30Z', 'Asia/Tokyo')?.toISOString()).toBe('2026-11-22T05:41:30.000Z');
    expect(parseCaptureTime('unknown', 'America/Phoenix')).toBeNull();
  });
});

describe('captureClock', () => {
  it('shows the clock at the site', () => {
    process.env.TZ = 'Asia/Tokyo';
    expect(captureClock('20261121-224130', 'America/Phoenix')).toBe(captureClock('2026-11-22T05:41:30Z', 'America/Phoenix'));
    expect(captureClock('unknown')).toBe('unknown');
  });
});
