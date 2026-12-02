import { describe, it, expect } from 'vitest';
import { groupProblems } from '../../server/lib/asiair/captureLog';
import { guideStats, nightOfLocal, parseAutorunLog, parseGuideLog, sampleFrames, type GuideFrame } from '../../server/lib/asiair/logParse';

// Lines in the ASIAIR's own wording, from real logs (firmware 45.21), trimmed.
const AUTORUN = `Log enabled at 2026/12/01 18:45:17
2026/12/01 18:45:17 Plan NGC 869 Start
2026/12/01 18:45:18 [Autorun|Begin] NGC 869 Start
2026/12/01 18:45:36 [AutoCenter|End] Too far from center, distance = 95%(0.741191°)
2026/12/01 18:46:01 [AutoCenter|End] The target is centered
2026/12/01 18:46:01 CAA starts rotating: current angle = 175.5, target angle = 16.0
2026/12/01 18:46:44 [Guide] Select Guide Star failed, no star found
2026/12/01 18:52:22 Shooting 300 light frames, exposure 60.0s Bin1
2026/12/01 18:52:22 Filter change, H change to None
2026/12/01 18:52:30 [AutoFocus|Begin] Run AF when filter changed, H changed to None, exposure 20.0s Bin2, temperature 1.1℃
2026/12/01 18:52:53 Find Focus Star: detect and calculate star size 15.0 ,  EAF position 5792
2026/12/01 18:53:44 Calculate V-Curve: detect and calculate star size 0.0 ,  EAF position 5942
2026/12/01 18:56:49 Calculate V-Curve: detect and calculate star size 7.2 ,  EAF position 5282
2026/12/01 19:02:13 Auto focus succeeded, the focused position is 5282
2026/12/01 19:02:13 [AutoFocus|End] Auto focus succeeded
2026/12/01 19:03:45 Light Exposure 60.0s image 1#
2026/12/01 19:04:46 Light Exposure 60.0s image 2#
2026/12/01 21:14:56 [AutoCenter|End] Plate Solve failed
2026/12/01 21:15:50 CAA rotation failed: obstacle encountered
2026/12/01 21:16:19 [AutoCenter|End] Cancel
2026/12/02 01:07:37 [Guide] Guide star lost
2026/12/02 02:09:23 [Meridian Flip|Begin] Wait 12min27s to Meridian Flip
2026/12/02 02:23:40 [Meridian Flip|End] Meridian Flip succeeded
2026/12/02 05:13:06 [Autorun|End] Finish Autorun
2026/12/02 05:21:55 Shooting 50 flat frames, auto-exposure Bin1
2026/12/02 05:22:01 Flat Exposure 120ms image 1#
2026/12/02 06:00:05 [AutoFocus|Begin] Run AF after Auto Meridian filpped, exposure 5.0s Bin2, temperature -0.4℃
2026/12/02 06:00:48 Cancel AF Manually
2026/12/02 06:00:50 [AutoFocus|End] Auto focus failed
2026/12/02 06:01:00 Shutdown ASIAIR
Log disabled at 2026/12/02 06:01:00
`;

describe('mount lines', () => {
  it('reads where the mount went and solved, tracking and home, south of the equator too', () => {
    const ev = parseAutorunLog(`2026/12/01 18:45:18 Mount slews to target position: RA:2h21m45s DEC:+57°12'1"
2026/12/01 18:45:36 Solve succeeded: RA:2h26m32s DEC:-5°30'0" Angle = 175.609, Star number = 1556
2026/12/01 18:46:31 Start Tracking
2026/12/02 05:20:00 Stop Tracking
2026/12/02 05:20:01 Mount GoTo Home POS`);
    expect(ev.map(e => e.type)).toEqual(['slew', 'solve', 'tracking', 'tracking', 'home']);
    expect(ev[0].data.raHours).toBeCloseTo(2 + 21 / 60 + 45 / 3600, 6);
    expect(ev[0].data.decDeg).toBeCloseTo(57 + 12 / 60 + 1 / 3600, 6);
    expect(ev[1].data).toMatchObject({ decDeg: -5.5, angleDeg: 175.609, stars: 1556 });
    expect(ev[2].data).toEqual({ on: true });
    expect(ev[3].data).toEqual({ on: false });
  });
});

describe('parseAutorunLog', () => {
  const events = parseAutorunLog(AUTORUN);
  const of = (type: string) => events.filter(e => e.type === type);

  it('keeps the target each line ran under', () => {
    expect(of('target')).toHaveLength(1);
    expect(of('light').every(e => e.target === 'NGC 869')).toBe(true);
    expect(of('light').map(e => e.data)).toEqual([{ exposureSec: 60, index: 1 }, { exposureSec: 60, index: 2 }]);
  });

  it('reads the older wording of a light frame too', () => {
    expect(parseAutorunLog('2026/10/16 21:05:00 Exposure 180.0s image 12#')[0]).toMatchObject({ type: 'light', data: { exposureSec: 180, index: 12 } });
  });

  it('reads an autofocus with its position, temperature, reason and curve, leaving out sizes it could not measure', () => {
    const [af] = of('autofocus');
    expect(af.local).toBe('2026-12-01T19:02:13');
    expect(af.data).toEqual({
      position: 5282,
      temperatureC: 1.1,
      reason: 'Run AF when filter changed, H changed to None',
      curve: [{ position: 5792, size: 15 }, { position: 5282, size: 7.2 }],
    });
  });

  it('tells an autofocus someone cancelled from one that failed', () => {
    expect(of('autofocus_failed')).toHaveLength(0);
    expect(of('autofocus_cancelled')).toHaveLength(1);
  });

  it('reads the rotator, the flip, guiding trouble and the run end', () => {
    expect(of('rotate')[0].data).toEqual({ fromDeg: 175.5, toDeg: 16 });
    expect(of('rotate_failed')[0].data).toEqual({ reason: 'obstacle encountered' });
    expect(of('flip')).toHaveLength(1);
    expect(of('guide_lost')).toHaveLength(1);
    expect(of('guide_no_star')).toHaveLength(1);
    expect(of('run_end')[0].data).toEqual({ how: 'finished' });
    expect(of('shooting').map(e => e.data)).toEqual([
      { count: 300, frameType: 'light', exposureSec: 60, bin: 1 },
      { count: 50, frameType: 'flat', exposureSec: null, bin: 1 },
    ]);
    expect(of('shutdown')).toHaveLength(1);
  });

  it('counts a failed centering but not a cancelled one', () => {
    expect(of('center_failed').map(e => e.data.reason)).toEqual(['Plate Solve failed']);
    expect(of('center')).toHaveLength(1);
  });
});

const GUIDE = `PHD2 version, Log version 2.5. Log enabled at 2026-12-01 18:51:10

Calibration Begins at 2026-12-01 18:40:00
Direction,Step,dx,dy,x,y,Dist
West,1,0.0,0.0,100.0,100.0,0.0
Calibration complete, mount = ZWO000.

Guiding Begins at 2026-12-01 19:02:34
Pixel scale = 2.00 arc-sec/px, Binning = 1, Focal length = 456 mm
Exposure = 10000 ms
Dec = 57.2 deg, Hour angle = -3.38 hr, Pier side = West, Rotator pos = 344.0
Frame,Time,mount,dx,dy,RARawDistance,DECRawDistance,RAGuideDistance,DECGuideDistance,RADuration,RADirection,DECDuration,DECDirection,XStep,YStep,StarMass,SNR,ErrorCode
INFO: SETTLING STATE CHANGE, Settling started
1,10.0,"Mount",-6.4,6.1,5.000,-5.000,2.5,-8.0,500,W,500,N,,,96,6.93,0
INFO: SETTLING STATE CHANGE, Settling complete
${Array.from({ length: 12 }, (_, i) => `${i + 2},${20 + i * 10}.0,"Mount",0,0,${i % 2 ? 0.5 : -0.5},${i % 2 ? 0.25 : -0.25},0,0,0,W,0,N,,,90,7.0,0`).join('\n')}
14,140.0,"DROP",,,,,,,,,,,,,0,0.00,2,"Star lost - low SNR"
Guiding Ends at 2026-12-01 19:05:00
`;

describe('parseGuideLog', () => {
  const runs = parseGuideLog(GUIDE);

  it('reads each guiding run and skips calibration steps', () => {
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ startLocal: '2026-12-01T19:02:34', endLocal: '2026-12-01T19:05:00', pixelScale: 2, exposureMs: 10000, pierSide: 'West' });
    expect(runs[0].frames).toHaveLength(14);
  });

  it('gives offsets in arc-seconds and marks settling and lost frames', () => {
    const [first] = runs[0].frames;
    expect(first).toEqual({ t: 10, ra: 10, dec: -10, dropped: false, settling: true });
    expect(runs[0].frames.at(-1)).toMatchObject({ dropped: true, ra: null, dec: null });
  });

  it('computes the RMS over guided frames only', () => {
    const st = guideStats(runs[0]);
    expect(st).toMatchObject({ frames: 14, dropped: 1, counted: 12 });
    expect(st.rmsRa).toBeCloseTo(1, 5);
    expect(st.rmsDec).toBeCloseTo(0.5, 5);
    expect(st.rmsTotal).toBeCloseTo(Math.hypot(1, 0.5), 5);
    expect(st.peakRa).toBeCloseTo(1, 5);
  });

  it('gives no RMS for a run too short to say anything', () => {
    expect(guideStats({ ...runs[0], frames: runs[0].frames.slice(0, 5) }).rmsTotal).toBeNull();
  });
});

describe('sampleFrames', () => {
  it('thins a long run but keeps every lost star', () => {
    const frames: GuideFrame[] = Array.from({ length: 2000 }, (_, i) => ({ t: i, ra: 0, dec: 0, dropped: i === 777, settling: false }));
    const out = sampleFrames(frames, 100);
    expect(out.length).toBeLessThanOrEqual(102);
    expect(out.some(f => f.dropped)).toBe(true);
  });
});

describe('nightOfLocal', () => {
  it('puts the small hours on the evening before, across a month end', () => {
    expect(nightOfLocal('2026-12-01T18:45:17')).toBe('2026-12-01');
    expect(nightOfLocal('2026-12-02T05:21:55')).toBe('2026-12-01');
    expect(nightOfLocal('2026-03-01T02:00:00')).toBe('2026-02-28');
    expect(nightOfLocal('2027-01-01T00:30:00')).toBe('2026-12-31');
  });
});

describe('groupProblems', () => {
  it('makes one group of the same trouble a few minutes apart, and a new one after a long gap', () => {
    const lost = (local: string) => ({ local, type: 'guide_lost' as const, target: 'NGC 869', message: '[Guide] Guide star lost', data: {} });
    const groups = groupProblems([lost('2026-12-01T21:01:00'), lost('2026-12-01T21:05:00'), lost('2026-12-01T23:00:00')]);
    expect(groups.map(g => g.length)).toEqual([2, 1]);
  });
});
