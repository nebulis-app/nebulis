import { describe, it, expect } from 'vitest';
import type { FrameAnalysisRow, FrameFlag, FrameGrade } from '../../src/lib/api/frameAnalysis';
import {
  captureTime, clickSelection, countByFilter, filterRows, isFlagged, longestGap, needsDecision, orderRows,
  queueOf, sharedPrefixLength, summaryOf, timelineTicks,
} from '../../src/lib/frameReview/logic';
import type { FrameAnalysisReport } from '../../src/lib/api/frameAnalysis';

function row(name: string, o: {
  stamp?: string; score?: number; grade?: FrameGrade; flags?: FrameFlag[]; stars?: number; fwhm?: number; round?: number;
  review?: 'keep' | 'reject' | null; telescopeRejected?: boolean;
} = {}): FrameAnalysisRow {
  const measured = o.score !== undefined;
  return {
    path: `obj/${name}`,
    name,
    timestamp: o.stamp ?? null,
    thumbUrl: null,
    downloadUrl: '',
    // The list never reads the library record; the cast keeps the fixture small.
    file: {} as FrameAnalysisRow['file'],
    metrics: measured
      ? {
        width: 100, height: 100, starCount: o.stars ?? 100, fwhm: o.fwhm ?? 3, elongation: o.round ?? 1.1, orientation: null,
        background: 1000, noise: 10, gradient: 0, peakSNR: null, streak: null, saturatedFraction: 0, ra: null, dec: null,
      }
      : null,
    verdict: measured
      ? { score: o.score ?? 0, grade: o.grade ?? 'good', flags: o.flags ?? [], reasons: [] }
      : null,
    review: o.review ?? null,
    telescopeRejected: o.telescopeRejected ?? false,
    kept: o.review ? o.review === 'keep' : o.grade !== 'bad',
  };
}

describe('captureTime', () => {
  it('reads the telescope stamp as a wall-clock time', () => {
    const d = captureTime('20260418-210530');
    expect(d?.getFullYear()).toBe(2026);
    expect(d?.getHours()).toBe(21);
    expect(d?.getMinutes()).toBe(5);
    expect(d?.getSeconds()).toBe(30);
  });
  it('answers null when there is no stamp', () => {
    expect(captureTime(null)).toBeNull();
    expect(captureTime('stacked.fits')).toBeNull();
  });
});

describe('orderRows', () => {
  const rows = [
    row('c', { stamp: '20260418-210200', score: 90, stars: 300 }),
    row('a', { stamp: '20260418-210000', score: 40, grade: 'bad', flags: ['clouds'], stars: 80 }),
    row('b', { stamp: '20260418-210100' }), // not measured
    row('d', { stamp: '20260418-210300', score: 70, grade: 'fair', flags: ['trails', 'soft'], stars: 200, round: 1.9 }),
  ];

  it('lists a night in capture order by default, unmeasured frames among the rest', () => {
    const out = orderRows(rows, { sortKey: 'time', ascending: true });
    expect(out.map(r => r.name)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('puts unmeasured frames last whichever way a measured column runs', () => {
    const up = orderRows(rows, { sortKey: 'score', ascending: true }).map(r => r.name);
    const down = orderRows(rows, { sortKey: 'score', ascending: false }).map(r => r.name);
    expect(up).toEqual(['a', 'd', 'c', 'b']);
    expect(down).toEqual(['c', 'd', 'a', 'b']);
  });

  it('sorts by how much is wrong: worse grade first, then more flags', () => {
    const out = orderRows(rows, { sortKey: 'flags', ascending: true }).map(r => r.name);
    expect(out.slice(0, 3)).toEqual(['a', 'd', 'c']);
  });

  it('sorts file names the way a person counts', () => {
    const named = [row('Light_10.fit'), row('Light_2.fit'), row('Light_1.fit')];
    expect(orderRows(named, { sortKey: 'file', ascending: true }).map(r => r.name))
      .toEqual(['Light_1.fit', 'Light_2.fit', 'Light_10.fit']);
  });
});

describe('orderRows by camera angle', () => {
  it('groups the frames of each rotation, frames without an angle last either way', () => {
    const at = (name: string, angle: number | null) => ({ ...row(name), cameraAngleDeg: angle });
    const rows = [at('a', 356.5), at('b', 16), at('c', null), at('d', 15.6), at('e', 356.4)];
    expect(orderRows(rows, { sortKey: 'angle', ascending: true }).map(r => r.name)).toEqual(['d', 'b', 'e', 'a', 'c']);
    expect(orderRows(rows, { sortKey: 'angle', ascending: false }).map(r => r.name)).toEqual(['a', 'e', 'b', 'd', 'c']);
  });
});

describe('needsDecision and the filters', () => {
  const rows = [
    row('a', { score: 30, grade: 'bad', flags: ['clouds'] }),
    row('b', { score: 70, grade: 'fair', flags: ['streak'], review: 'keep' }),
    row('c', { score: 60, grade: 'fair', flags: ['soft'] }),
    row('d', { score: 40, grade: 'bad' }), // bad without a flag: still a finding
    row('e', { score: 95 }),
    row('f'), // not measured
  ];

  it('is a finding when the analyzer flagged the frame or graded it bad', () => {
    expect(rows.map(r => isFlagged(r))).toEqual([true, true, true, true, false, false]);
  });

  it('is the queue when it carries a decision that has not been made yet', () => {
    expect(rows.map(r => needsDecision(r))).toEqual([true, false, true, true, false, false]);
  });

  it('treats an unmeasured frame as not yet work, and a decided one as not work either', () => {
    expect(needsDecision(row('unmeasured'))).toBe(false);
    expect(needsDecision(row('kept', { score: 30, grade: 'bad', flags: ['clouds'], review: 'keep' }))).toBe(false);
  });

  it('selects exactly what it counts', () => {
    const counts = countByFilter(rows);
    expect(counts).toEqual({ toDecide: 3, bad: 2, flagged: 4, kept: 1, notRejected: 6, rejected: 0, all: 6 });
    expect(filterRows(rows, 'toDecide').map(r => r.name)).toEqual(['a', 'c', 'd']);
    expect(filterRows(rows, 'bad').map(r => r.name)).toEqual(['a', 'd']);
    expect(filterRows(rows, 'flagged').map(r => r.name)).toEqual(['a', 'b', 'c', 'd']);
    expect(filterRows(rows, 'kept').map(r => r.name)).toEqual(['b']);
    expect(filterRows(rows, 'all')).toHaveLength(6);
  });
});

describe('summaryOf', () => {
  it('counts a frame once when it is both bad and flagged', () => {
    const s = summaryOf([
      row('a', { score: 30, grade: 'bad', flags: ['clouds'] }),
      row('b', { score: 70, grade: 'fair', flags: ['streak'] }),
      row('c', { score: 95 }),
      row('d'),
    ]);
    expect(s.flagged).toBe(2);
    expect(s.bad).toBe(1);
    expect(s.toDecide).toBe(2);
    expect(s.badPaths).toEqual(['obj/a']);
    expect(s.flaggedPaths).toEqual(['obj/a', 'obj/b']);
  });

  it('groups problem frames by flag and by the decision already made', () => {
    const s = summaryOf([
      row('a', { score: 30, grade: 'bad', flags: ['clouds'], review: 'keep' }),
      row('b', { score: 70, grade: 'fair', flags: ['streak', 'soft'], review: 'reject' }),
      row('c', { score: 60, grade: 'fair', flags: ['soft'] }),
      row('d', { score: 40, grade: 'bad' }), // bad without a flag, still in the flagged set
      row('e', { score: 95 }),
    ]);
    expect(s.flagged).toBe(4);
    expect(s.kept).toBe(1);
    expect(s.rejected).toBe(1);
    expect(s.decided).toBe(2);
    expect(s.toDecide).toBe(2);
    expect(s.bad).toBe(2);
    expect(s.flaggedPaths).toEqual(['obj/a', 'obj/b', 'obj/c', 'obj/d']);
    expect(s.flagPaths.clouds).toEqual(['obj/a']);
    expect(s.flagPaths.soft).toEqual(['obj/b', 'obj/c']);
    expect(s.flagPaths.noisy).toEqual([]);
  });

  it('counts a decision on a good frame as a decision, but not as cleanup work', () => {
    const s = summaryOf([
      row('a', { score: 95, review: 'reject' }),
      row('b', { score: 95, review: 'keep' }),
    ]);
    expect(s.flagged).toBe(0);
    expect(s.toDecide).toBe(0);
    // The Kept and Rejected filters are about the decision, whatever the grade.
    expect(s.kept).toBe(1);
    expect(s.rejected).toBe(1);
    expect(s.decided).toBe(2);
  });

  it('counts a decision on an unmeasured frame the same way the filters do', () => {
    // A frame that failed to read has no verdict, and the viewer can still mark it. The header and
    // the Kept chip must agree about that frame.
    const rows = [row('a', { review: 'keep' }), row('b'), row('c', { score: 90 })];
    const s = summaryOf(rows);
    const counts = countByFilter(rows);
    expect(counts.kept).toBe(1);
    expect(s.kept).toBe(1);
    expect(s.decided).toBe(counts.kept + counts.rejected);
    expect(s.measured).toBe(1);
  });
});

describe('longestGap', () => {
  const at = (s: number) => {
    const t = new Date(2026, 3, 18, 21, 0, 0).getTime() + s * 1000;
    const d = new Date(t);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  };

  it('finds a pause that is both long and out of step with the rest', () => {
    const stamps = [0, 10, 20, 30, 40, 700, 710, 720].map(at);
    const gap = longestGap(stamps.map((s, i) => row(`f${i}`, { stamp: s })));
    expect(gap?.seconds).toBe(660);
  });

  it('says nothing for an even night or a short one', () => {
    const even = [0, 10, 20, 30, 40, 50].map(at).map((s, i) => row(`f${i}`, { stamp: s }));
    expect(longestGap(even)).toBeNull();
    expect(longestGap([row('a', { stamp: at(0) }), row('b', { stamp: at(900) })])).toBeNull();
  });
});

describe('sharedPrefixLength', () => {
  it('trims what every file of a night shares, at a separator', () => {
    const names = ['Light_M 51_10.0s_IRCUT_20260418-210000.fit', 'Light_M 51_10.0s_IRCUT_20260418-210010.fit'];
    const n = sharedPrefixLength(names);
    // Backed up to the separator before the digits that differ, so a number is never cut in half.
    expect(names[0].slice(0, n)).toBe('Light_M 51_10.0s_IRCUT_20260418-');
    expect(names[0].slice(n)).toBe('210000.fit');
  });
  it('leaves a lone name or an uneven set alone', () => {
    expect(sharedPrefixLength(['a.fit'])).toBe(0);
    expect(sharedPrefixLength(['abc.fit', 'xyz.fit'])).toBe(0);
  });
});

describe('timelineTicks', () => {
  const at = (h: number, m: number) => new Date(2026, 9, 20, h, m).getTime();

  it('puts round times between the ends of a ten minute night, none on top of the end labels', () => {
    const ticks = timelineTicks(at(22, 19), at(22, 29));
    expect(ticks.map(t => new Date(t.at).getMinutes())).toEqual([20, 22, 24, 26, 28]);
    for (const t of ticks) expect(t.fraction).toBeGreaterThan(0.07);
  });

  it('steps by the half hour or hour over a long night', () => {
    const ticks = timelineTicks(at(21, 5), at(23, 50));
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    expect(ticks.every(t => new Date(t.at).getMinutes() % 30 === 0)).toBe(true);
  });

  it('adds none when the span is under three minutes or empty', () => {
    expect(timelineTicks(at(22, 0), at(22, 2))).toEqual([]);
    expect(timelineTicks(at(22, 0), at(22, 0))).toEqual([]);
  });
});

describe('queueOf', () => {
  const report = (frames: FrameAnalysisRow[], extra: Partial<FrameAnalysisReport> = {}): FrameAnalysisReport => ({
    objectId: 'obj',
    date: '2026-11-20',
    frames,
    reference: { stars: 240, fwhm: 3, elongation: 1.1, noise: 10, background: 900, weak: false },
    measured: frames.filter(f => f.verdict).length,
    total: frames.length,
    pending: 0,
    failures: {},
    ...extra,
  });

  it('counts a flagged frame with no decision as left to decide', () => {
    const q = queueOf(report([row('a.fit', { score: 18, grade: 'bad', flags: ['clouds'] }), row('b.fit', { score: 92 })]));
    expect(q).toMatchObject({ total: 2, measured: 2, toDecide: 1, complete: true, measuring: false, partlyMeasured: false });
  });

  it('is not complete while the worker still has frames to read', () => {
    const q = queueOf(report([row('a.fit', { score: 92 })], { total: 3, measured: 1, pending: 2 }));
    expect(q).toMatchObject({ measured: 1, complete: false, measuring: true, partlyMeasured: true });
  });

  it('counts a frame that could not be read as settled, but not as measured', () => {
    const q = queueOf(report([row('a.fit', { score: 92 }), row('b.fit')], { total: 2, measured: 1, failures: { 'obj/b.fit': 'timeout' } }));
    expect(q).toMatchObject({ measured: 1, complete: true, measuring: false, partlyMeasured: false });
  });

  it('counts a flagged frame that was already answered as decided', () => {
    const q = queueOf(report([row('a.fit', { score: 18, grade: 'bad', flags: ['clouds'], review: 'keep' })]));
    expect(q).toMatchObject({ toDecide: 0, complete: true });
  });

  it('is complete and empty for a night with no frames', () => {
    const q = queueOf(report([], { measured: 0, total: 0 }));
    expect(q).toMatchObject({ total: 0, measured: 0, toDecide: 0, complete: true, measuring: false, partlyMeasured: false });
  });

  it('reads as partly measured while frames are missing and nothing is pending', () => {
    const q = queueOf(report([row('a.fit', { score: 92 })], { total: 4, measured: 1, pending: 0 }));
    expect(q).toMatchObject({ measuring: false, partlyMeasured: true, complete: false });
  });

  it('does not call a never-measured night decided', () => {
    const q = queueOf(report([row('a.fit'), row('b.fit')], { measured: 0 }));
    expect(q).toMatchObject({ toDecide: 0, measured: 0, complete: false, partlyMeasured: false });
  });
});

describe('Not rejected and Shift + click (nebulis-app/nebulis#156)', () => {
  it('Not rejected is every frame but those marked Reject, decided or not', () => {
    const rows = [row('a', { review: 'keep' }), row('b', { review: 'reject' }), row('c'), row('d', { score: 20, grade: 'bad', flags: ['clouds'] })];
    expect(filterRows(rows, 'notRejected').map(r => r.name)).toEqual(['a', 'c', 'd']);
    expect(countByFilter(rows).notRejected).toBe(3);
  });

  const shown = ['a', 'b', 'c', 'd', 'e'];
  it('a plain click adds or removes one frame', () => {
    expect([...clickSelection(new Set(), shown, null, 'c', false)]).toEqual(['c']);
    expect([...clickSelection(new Set(['c', 'd']), shown, 'c', 'd', false)]).toEqual(['c']);
  });

  it('Shift + click ticks the range from the last frame clicked, either way down the list', () => {
    expect([...clickSelection(new Set(['b']), shown, 'b', 'e', true)].sort()).toEqual(['b', 'c', 'd', 'e']);
    expect([...clickSelection(new Set(['e']), shown, 'e', 'b', true)].sort()).toEqual(['b', 'c', 'd', 'e']);
  });

  it('Shift + click on a ticked frame unticks the range, and leaves the rest alone', () => {
    expect([...clickSelection(new Set(['a', 'b', 'c', 'd', 'e']), shown, 'b', 'd', true)].sort()).toEqual(['a', 'e']);
  });

  it('without an anchor on screen, Shift + click is a plain click', () => {
    expect([...clickSelection(new Set(), shown, null, 'd', true)]).toEqual(['d']);
    expect([...clickSelection(new Set(), shown, 'gone', 'd', true)]).toEqual(['d']);
  });
});

describe('frames the telescope rejected', () => {
  const rows = [
    row('good', { score: 90 }),
    row('failed', { score: 93, telescopeRejected: true }),
    row('failedFlagged', { score: 40, grade: 'bad', flags: ['clouds'], telescopeRejected: true }),
    row('failedKept', { score: 80, telescopeRejected: true, review: 'keep' }),
  ];

  it('count as rejected, and ask for no decision', () => {
    expect(filterRows(rows, 'rejected').map(r => r.name)).toEqual(['failed', 'failedFlagged']);
    expect(filterRows(rows, 'notRejected').map(r => r.name)).toEqual(['good', 'failedKept']);
    expect(filterRows(rows, 'toDecide')).toEqual([]);
    expect(countByFilter(rows)).toMatchObject({ rejected: 2, notRejected: 2, kept: 1, toDecide: 0 });
    expect(summaryOf(rows)).toMatchObject({ rejected: 2, kept: 1, toDecide: 0 });
  });

  it('are kept when the person says so', () => {
    expect(filterRows(rows, 'kept').map(r => r.name)).toEqual(['failedKept']);
  });
});
