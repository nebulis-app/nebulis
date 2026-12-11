import { describe, it, expect, beforeEach } from 'vitest';
import db from '../../server/lib/db';
import { captureNights, ingestLogFile, instantOf, postProblems, problemTitle } from '../../server/lib/asiair/captureLog';
import { deleteEntry, listEntries } from '../../server/lib/journal';

const TZ = 'Europe/Paris';
const AUTORUN = 'Autorun_Log_2026-12-01_184517.txt';
const GUIDE = 'PHD2_GuideLog_2026-12-01_185110.txt';

const autorun = (extra = '') => `2026/12/01 18:45:18 [Autorun|Begin] NGC 869 Start
2026/12/01 19:02:13 [AutoFocus|Begin] Run AF when filter changed, H changed to None, exposure 20.0s Bin2, temperature 1.1℃
2026/12/01 19:02:13 Auto focus succeeded, the focused position is 5282
2026/12/01 19:03:45 Light Exposure 60.0s image 1#
2026/12/01 19:04:46 Light Exposure 60.0s image 2#
2026/12/01 21:15:50 CAA rotation failed: obstacle encountered
2026/12/01 21:24:10 CAA rotation failed: obstacle encountered
2026/12/02 01:07:37 [Guide] Guide star lost
${extra}`;

const guide = `Guiding Begins at 2026-12-01 19:02:34
Pixel scale = 1.00 arc-sec/px, Binning = 1, Focal length = 456 mm
${Array.from({ length: 20 }, (_, i) => `${i + 1},${i * 10}.0,"Mount",0,0,${i % 2 ? 1 : -1},${i % 2 ? 2 : -2},0,0,0,W,0,N,,,90,7.0,0`).join('\n')}
Guiding Ends at 2026-12-01 19:06:00
`;

// A few days after the logged night, so its problems are recent enough for the logbook.
const NOW = new Date('2026-12-03T12:00:00Z');

beforeEach(() => {
  for (const t of ['asiairEvents', 'asiairGuideRuns', 'asiairLogFiles', 'asiairLogbookPosted', 'journalEntries']) db.prepare(`DELETE FROM ${t}`).run();
});

describe('ASIAIR capture log', () => {
  it('reads a night from its logs: targets, frames, autofocus and guiding', () => {
    ingestLogFile('t1', AUTORUN, autorun(), TZ);
    ingestLogFile('t1', GUIDE, guide, TZ);
    const [night] = captureNights('2026-12-01');
    expect(night.telescopeId).toBe('t1');
    expect(night.targets).toEqual([expect.objectContaining({ target: 'NGC 869', lights: 2, exposureSec: 120 })]);
    expect(night.summary).toMatchObject({ lights: 2, autofocus: 1, problems: 3, guideFrames: 20, guideDropped: 0 });
    expect(night.summary.rmsRa).toBeCloseTo(1, 5);
    expect(night.summary.rmsDec).toBeCloseTo(2, 5);
    // Single frames are counted, not listed.
    expect(night.events.some(e => e.type === 'light')).toBe(false);
    expect(night.guideRuns[0].samples).toHaveLength(20);
    // 01:07 belongs to the night of Dec 1, and the ASIAIR's clock is the site's.
    expect(night.events.at(-1)).toMatchObject({ type: 'guide_lost', at: '2026-12-02T00:07:37.000Z' });
    expect(captureNights('2026-12-02')).toEqual([]);
  });

  it('reads a grown file again in place of what it gave before', () => {
    ingestLogFile('t1', AUTORUN, autorun(), TZ);
    ingestLogFile('t1', AUTORUN, autorun('2026/12/02 03:00:00 Light Exposure 60.0s image 3#'), TZ);
    expect(captureNights('2026-12-01')[0].summary.lights).toBe(3);
  });

  it('writes each problem to the logbook once, repeated trouble as one entry, and never again once deleted', () => {
    const problems = ingestLogFile('t1', AUTORUN, autorun(), TZ);
    expect(postProblems('t1', AUTORUN, problems, TZ, NOW)).toBe(2);
    expect(postProblems('t1', AUTORUN, problems, TZ, NOW)).toBe(0);
    const entries = listEntries({ night: '2026-12-01' });
    expect(entries.map(e => [e.kind, e.title, e.source])).toEqual([
      ['problem', 'CAA rotation failed: obstacle encountered (×2)', 'asiair'],
      ['problem', 'Guide star lost', 'asiair'],
    ]);
    expect(entries[0].at).toBe(instantOf('2026-12-01T21:15:50', TZ));
    expect(entries[0].body).toBe('ASIAIR · NGC 869\n21:15, 21:24');

    deleteEntry(entries[1].id);
    postProblems('t1', AUTORUN, problems, TZ, NOW);
    expect(listEntries({ night: '2026-12-01' })).toHaveLength(1);
  });

  it('brings a kept entry up to date when the same trouble comes back during the night', () => {
    const first = ingestLogFile('t1', AUTORUN, autorun(), TZ);
    postProblems('t1', AUTORUN, first, TZ, NOW);
    const more = ingestLogFile('t1', AUTORUN, autorun('2026/12/01 21:30:00 CAA rotation failed: obstacle encountered'), TZ);
    postProblems('t1', AUTORUN, more, TZ, NOW);
    const rotator = listEntries({ night: '2026-12-01' }).find(e => e.title.startsWith('CAA'));
    expect(rotator?.title).toBe('CAA rotation failed: obstacle encountered (×3)');
  });

  it('leaves old nights out of the logbook, so a first sync does not flood it', () => {
    const problems = ingestLogFile('t1', AUTORUN, autorun(), TZ);
    expect(postProblems('t1', AUTORUN, problems, TZ, new Date('2027-01-15T12:00:00Z'))).toBe(0);
  });

  it('reads a file again in the zone it was first read in, whatever the site is now', () => {
    ingestLogFile('t1', AUTORUN, autorun(), TZ);
    const first = captureNights('2026-12-01')[0]!.targets[0]!.firstAt;
    ingestLogFile('t1', AUTORUN, autorun(), 'Asia/Tokyo');
    expect(captureNights('2026-12-01')[0]!.targets[0]!.firstAt).toBe(first);
  });

  it('names a centering that failed', () => {
    expect(problemTitle({ type: 'center_failed', message: '[AutoCenter|End] Plate Solve failed' })).toBe('Auto-center: Plate Solve failed');
    expect(problemTitle({ type: 'guide_lost', message: '[Guide] Guide star lost' })).toBe('Guide star lost');
  });
});
