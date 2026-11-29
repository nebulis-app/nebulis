import { describe, expect, it } from 'vitest';
import { matchSubFrames, type SubFrameRow } from '../../server/lib/seestar/sessionSubFrames';

const CHICAGO = 'America/Chicago';

/** A sub-frame the library holds: the file name's raw local date and time, and the exposure the header cache read, when it did. */
const row = (captureDate: string, captureTime: string, exposureSec: number | null = 30, fileName = `Light_NGC7789_30.0s_IRCUT_${captureDate.replace(/-/g, '')}-${captureTime}.fit`): SubFrameRow =>
  ({ captureDate, captureTime, fileName, exposureSec });

/** Frames every `stepS` seconds from a local clock time, as `HHMMSS` stamps on one date. */
function run(captureDate: string, startHms: [number, number, number], count: number, stepS = 35, exposureSec: number | null = 30): SubFrameRow[] {
  const start = startHms[0] * 3600 + startHms[1] * 60 + startHms[2];
  return Array.from({ length: count }, (_, i) => {
    const s = start + i * stepS;
    const pad = (n: number) => String(n).padStart(2, '0');
    return row(captureDate, `${pad(Math.floor(s / 3600) % 24)}${pad(Math.floor(s / 60) % 60)}${pad(s % 60)}`, exposureSec);
  });
}

describe('matching a session to the library sub-frames inside its time window', () => {
  it('counts the frames of a plan session and leaves out a later run of the same object', () => {
    // Caroline's Rose: 20:05:47 to 20:30:33 local (CST, UTC-6).
    const session = { startedAt: '2026-11-21T02:05:47Z', endedAt: '2026-11-21T02:30:33Z' };
    const rows = [...run('2026-11-20', [20, 7, 8], 38), ...run('2026-11-20', [21, 0, 0], 20)];
    expect(matchSubFrames(session, rows, CHICAGO)).toEqual({ frames: 38, exposureS: 30 });
  });

  it('keeps two runs of one object in a night apart', () => {
    const rows = [...run('2026-11-20', [20, 0, 0], 10), ...run('2026-11-20', [23, 0, 0], 25)];
    expect(matchSubFrames({ startedAt: '2026-11-21T01:59:00Z', endedAt: '2026-11-21T02:10:00Z' }, rows, CHICAGO).frames).toBe(10);
    expect(matchSubFrames({ startedAt: '2026-11-21T04:59:00Z', endedAt: '2026-11-21T05:20:00Z' }, rows, CHICAGO).frames).toBe(25);
  });

  it('follows the local clock across midnight, whatever the UTC date', () => {
    // 23:11:15 on the 20th to 00:59:54 on the 21st, local: 05:11:15Z to 06:59:54Z on the 21st.
    const session = { startedAt: '2026-11-21T05:11:15Z', endedAt: '2026-11-21T06:59:54Z' };
    const rows = [...run('2026-11-20', [23, 12, 0], 10), ...run('2026-11-21', [0, 0, 27], 20), ...run('2026-11-21', [1, 30, 0], 5)];
    expect(matchSubFrames(session, rows, CHICAGO).frames).toBe(30);
  });

  it('allows a minute either side of the session, and no more', () => {
    const session = { startedAt: '2026-11-21T02:00:00Z', endedAt: '2026-11-21T02:10:00Z' };
    expect(matchSubFrames(session, [row('2026-11-20', '195920')], CHICAGO).frames).toBe(1);
    expect(matchSubFrames(session, [row('2026-11-20', '195850')], CHICAGO).frames).toBeNull();
    expect(matchSubFrames(session, [row('2026-11-20', '201050')], CHICAGO).frames).toBe(1);
    expect(matchSubFrames(session, [row('2026-11-20', '201150')], CHICAGO).frames).toBeNull();
  });

  it('gives nothing, not zero, when no file is in the window, and for a session still running', () => {
    expect(matchSubFrames({ startedAt: '2026-11-21T02:00:00Z', endedAt: '2026-11-21T02:10:00Z' }, run('2026-11-20', [22, 0, 0], 5), CHICAGO)).toEqual({ frames: null, exposureS: null });
    expect(matchSubFrames({ startedAt: '2026-11-21T02:00:00Z', endedAt: '2026-11-21T02:10:00Z' }, [], CHICAGO)).toEqual({ frames: null, exposureS: null });
    expect(matchSubFrames({ startedAt: '2026-11-21T02:00:00Z', endedAt: null }, run('2026-11-20', [20, 0, 0], 5), CHICAGO)).toEqual({ frames: null, exposureS: null });
  });

  it('reads the exposure from the header cache, else from the file name, else leaves it out', () => {
    const session = { startedAt: '2026-11-21T02:00:00Z', endedAt: '2026-11-21T02:30:00Z' };
    const cached = [row('2026-11-20', '200100', 10), row('2026-11-20', '200200', 10), row('2026-11-20', '200300', 20)];
    expect(matchSubFrames(session, cached, CHICAGO).exposureS).toBe(10);
    const named = [row('2026-11-20', '200100', null, 'Light_M2_20.0s_IRCUT_20261120-200100.fit'), row('2026-11-20', '200200', null, 'Light_M2_20.0s_IRCUT_20261120-200200.fit')];
    expect(matchSubFrames(session, named, CHICAGO).exposureS).toBe(20);
    const neither = [row('2026-11-20', '200100', null, 'weird-name.fit')];
    expect(matchSubFrames(session, neither, CHICAGO)).toEqual({ frames: 1, exposureS: null });
  });

  it('reads every row\'s raw capture date, whichever kind of folder it came from', () => {
    // 23:11:15 on the 20th to 00:59:54 on the 21st, local (CST). A frame after midnight keeps its raw
    // date (2026-11-21); only the session's own clock decides whether it is inside the window.
    const session = { startedAt: '2026-11-21T05:11:15Z', endedAt: '2026-11-21T06:59:54Z' };
    const rows = [row('2026-11-20', '231300'), row('2026-11-21', '003000'), row('2026-11-21', '005256')];
    expect(matchSubFrames(session, rows, CHICAGO).frames).toBe(3);
    // The old linked-folder convention stored those after-midnight frames under the evening before.
    // Read as raw dates that is the previous night, so only the 23:13 frame is in this window — which
    // is exactly why migrateLinkedCaptureDates converts existing rows to raw dates.
    const nightConvention = [row('2026-11-20', '231300'), row('2026-11-20', '003000'), row('2026-11-20', '005256')];
    expect(matchSubFrames(session, nightConvention, CHICAGO).frames).toBe(1);
    // A frame from the evening of the 20th, 20:00, is far outside the window.
    expect(matchSubFrames(session, [row('2026-11-20', '200000')], CHICAGO).frames).toBeNull();
  });

  it('never counts one frame for two consecutive nights of the same object', () => {
    // The regression: a linked row's date used to be read two ways (the stored night and the day
    // after), and the phantom 24-hours-early reading landed inside the previous night's session.
    const night1 = { startedAt: '2026-11-20T04:00:00Z', endedAt: '2026-11-20T09:00:00Z' }; // Nov 19 22:00 -> Nov 20 03:00 CST
    const night2 = { startedAt: '2026-11-21T02:00:00Z', endedAt: '2026-11-21T08:00:00Z' }; // Nov 20 20:00 -> Nov 21 02:00 CST
    const night1Rows = [row('2026-11-20', '003000'), row('2026-11-20', '003500')];
    const night2Rows = [row('2026-11-21', '003000'), row('2026-11-21', '003500')];
    expect(matchSubFrames(night1, night1Rows, CHICAGO).frames).toBe(2);
    expect(matchSubFrames(night2, night2Rows, CHICAGO).frames).toBe(2);
    const all = [...night1Rows, ...night2Rows];
    expect(matchSubFrames(night1, all, CHICAGO).frames).toBe(2);
    expect(matchSubFrames(night2, all, CHICAGO).frames).toBe(2);
  });

  it('skips a file with no stamp, or a stamp it cannot read', () => {
    const session = { startedAt: '2026-11-21T02:00:00Z', endedAt: '2026-11-21T02:30:00Z' };
    const rows: SubFrameRow[] = [
      { captureDate: null, captureTime: '200100', fileName: 'a.fit', exposureSec: 30, sourceId: null },
      { captureDate: '2026-11-20', captureTime: null, fileName: 'b.fit', exposureSec: 30, sourceId: null },
      { captureDate: '2026-11-20', captureTime: 'abc', fileName: 'c.fit', exposureSec: 30, sourceId: null },
      row('2026-11-20', '200100'),
    ];
    expect(matchSubFrames(session, rows, CHICAGO).frames).toBe(1);
  });
});
