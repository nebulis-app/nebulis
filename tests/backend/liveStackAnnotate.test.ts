import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(root, 'nebulis-livestack-annotate-'));
});

const astap = vi.hoisted(() => ({ ready: false, solve: vi.fn() }));
vi.mock('../../server/lib/annotate/astap', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/annotate/astap')>();
  return { ...real, getSolverStatus: () => ({ ...real.getSolverStatus(), ready: astap.ready }), solve: astap.solve };
});

import { annotateLivePicture, turnedWcs, liveSolveState, resetLiveSolvesForTests } from '../../server/lib/liveStack/annotate';
import { approximateWcs } from '../../server/lib/annotate/wcs';
import type { ScopeTelemetry } from '../../server/lib/seestar/telemetry';

const PICTURE = { width: 1080, height: 1920 };
// M31 is at 00h42m44s +41d16m.
const M31 = { raHours: 0.7122, decDeg: 41.269 };

function telemetry(patch: { pointing?: Partial<ScopeTelemetry['pointing']>; solve?: Partial<NonNullable<ScopeTelemetry['solve']>> | null }): ScopeTelemetry {
  const solve = patch.solve === null ? null : {
    at: null, state: 'complete', raHours: M31.raHours, decDeg: M31.decDeg, fovShortDeg: 1.28, fovLongDeg: 2.28,
    focalLengthMm: 250, angleDeg: null, stars: 80, ...patch.solve,
  };
  return { pointing: { ...M31, altDeg: 60, azDeg: 120, ...patch.pointing }, solve } as unknown as ScopeTelemetry;
}

describe('annotateLivePicture', () => {
  it('places the target at the middle of the picture from the telescope\'s own solve', () => {
    const r = annotateLivePicture(telemetry({}), PICTURE, { kind: 'seestar-s50', targetId: 'M31', camera: 'main' });
    expect(r.quality).toBe('approximate');
    const m31 = r.annotations.find(a => a.id === 'M31');
    expect(m31).toBeDefined();
    expect(Math.abs((m31?.x ?? 0) - PICTURE.width / 2)).toBeLessThan(5);
    expect(Math.abs((m31?.y ?? 0) - PICTURE.height / 2)).toBeLessThan(5);
  });

  it('uses the mount\'s pointing and the telescope\'s known field when it has not solved', () => {
    const r = annotateLivePicture(telemetry({ solve: null }), PICTURE, { kind: 'seestar-s50', targetId: 'M31', camera: 'main' });
    expect(r.quality).toBe('approximate');
    expect(r.annotations.some(a => a.id === 'M31')).toBe(true);
  });

  it('ignores a solve from an earlier target', () => {
    const r = annotateLivePicture(telemetry({ pointing: { raHours: 12, decDeg: 10 } }), PICTURE, { kind: 'seestar-s50', targetId: null, camera: 'main' });
    expect(r.annotations.some(a => a.id === 'M31')).toBe(false);
  });

  it('says why when there is nothing to go on', () => {
    expect(annotateLivePicture(null, PICTURE, { kind: 'seestar-s50', targetId: null, camera: 'main' }).reason).toBe('no-position');
    expect(annotateLivePicture(telemetry({}), null, { kind: 'seestar-s50', targetId: null, camera: 'main' }).quality).toBe('unavailable');
    expect(annotateLivePicture(telemetry({}), PICTURE, { kind: 'seestar-s50', targetId: null, camera: 'wide' }).reason).toBe('unknown-field');
  });

  it('turning by zero leaves the north-up estimate alone, and a turn keeps the scale', () => {
    const base = approximateWcs({ raDeg: 10, decDeg: 41, width: 1080, height: 1920, longSideDeg: 2.28 });
    expect(turnedWcs(base, 0).cd).toEqual({ cd11: base.cd.cd11, cd12: -0, cd21: -0, cd22: base.cd.cd22 });
    const turned = turnedWcs(base, 30).cd;
    expect(Math.abs(turned.cd11 * turned.cd22 - turned.cd12 * turned.cd21)).toBeCloseTo(Math.abs(base.cd.cd11 * base.cd.cd22), 12);
  });
});

describe('the live plate solve', () => {
  const center = { raDeg: M31.raHours * 15, decDeg: M31.decDeg };
  const jpeg = vi.fn(async () => Buffer.from('jpeg'));
  const ctx = (now?: number, at = center) => ({ center: at, longSideDeg: 2.28, picture: PICTURE, jpeg, now });
  const settle = () => new Promise(resolve => setTimeout(resolve, 20));
  const solved = () => approximateWcs({ raDeg: center.raDeg, decDeg: center.decDeg, width: PICTURE.width, height: PICTURE.height, longSideDeg: 2.28 });

  beforeEach(() => { resetLiveSolvesForTests(); astap.ready = true; astap.solve.mockReset(); jpeg.mockClear(); });

  it('does not start without the solver installed', () => {
    astap.ready = false;
    expect(liveSolveState('t:main', ctx()).solve.state).toBe('idle');
    expect(astap.solve).not.toHaveBeenCalled();
  });

  it('solves in the background, then answers with the solution, and calls the rings solved', async () => {
    astap.solve.mockResolvedValue(solved());
    expect(liveSolveState('t:main', ctx()).solve.state).toBe('running');
    await settle();
    const state = liveSolveState('t:main', ctx());
    expect(state.wcs).not.toBeNull();
    expect(astap.solve).toHaveBeenCalledTimes(1);
    const r = annotateLivePicture(telemetry({}), PICTURE, { kind: 'seestar-s50', targetId: 'M31', camera: 'main' }, state);
    expect(r.quality).toBe('solved');
    expect(r.annotations.some(a => a.id === 'M31')).toBe(true);
  });

  it('keeps one solution for the same target, and renews it after a few minutes', async () => {
    astap.solve.mockResolvedValue(solved());
    const t0 = Date.now();
    liveSolveState('t:main', ctx(t0));
    await settle();
    liveSolveState('t:main', ctx(t0 + 60_000));
    expect(astap.solve).toHaveBeenCalledTimes(1);
    liveSolveState('t:main', ctx(t0 + 6 * 60_000));
    await settle();
    expect(astap.solve).toHaveBeenCalledTimes(2);
  });

  it('drops the solution when the telescope moves to another target', async () => {
    astap.solve.mockResolvedValue(solved());
    liveSolveState('t:main', ctx());
    await settle();
    expect(liveSolveState('t:main', ctx()).wcs).not.toBeNull();
    astap.solve.mockResolvedValue(solved());
    expect(liveSolveState('t:main', ctx(undefined, { raDeg: 200, decDeg: 10 })).wcs).toBeNull();
  });

  it('reports a solve that found nothing, keeps the estimate, and tries again after a minute', async () => {
    astap.solve.mockRejectedValue(new Error('No solution found.'));
    const t0 = Date.now();
    liveSolveState('t:main', ctx(t0));
    await settle();
    const failed = liveSolveState('t:main', ctx(t0 + 10_000));
    expect(failed.solve).toEqual({ state: 'failed', message: 'No solution found.' });
    expect(astap.solve).toHaveBeenCalledTimes(1);
    const r = annotateLivePicture(telemetry({}), PICTURE, { kind: 'seestar-s50', targetId: 'M31', camera: 'main' }, failed);
    expect(r.quality).toBe('approximate');
    expect(r.solve.state).toBe('failed');
    liveSolveState('t:main', ctx(t0 + 70_000));
    await settle();
    expect(astap.solve).toHaveBeenCalledTimes(2);
  });
});
