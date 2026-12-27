import { describe, it, expect } from 'vitest';
import { measureFrame, measureSyntheticGrid } from '../../server/lib/frameAnalysis/measure';
import { isTelescopeRejectedFrame } from '../../server/lib/telescopeFiles';
import { rankFrames, rankNight, verdictFor, referenceFor, isFrameKept, focalGroups } from '../../server/lib/frameAnalysis/ranking';

/** Deterministic noise so the suite is stable. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

interface FieldOptions {
  stars?: number;
  seed?: number;
  /** Gaussian sigmas along x and y: unequal values make every star a short streak. */
  sigmaX?: number;
  sigmaY?: number;
  /** A straight bright line across the frame. */
  streak?: boolean;
}

function field(w: number, h: number, o: FieldOptions = {}): Float32Array {
  const rand = rng(o.seed ?? 1);
  const data = new Float32Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = 1000 + (rand() + rand() + rand() - 1.5) * 12;
  const sx = o.sigmaX ?? 1.6, sy = o.sigmaY ?? 1.6;
  const n = o.stars ?? 120;
  for (let k = 0; k < n; k++) {
    const cx = 20 + rand() * (w - 40), cy = 20 + rand() * (h - 40);
    const amp = 300 + rand() * 4000;
    for (let y = Math.floor(cy - 8); y <= Math.ceil(cy + 8); y++) {
      for (let x = Math.floor(cx - 8); x <= Math.ceil(cx + 8); x++) {
        const dx = x - cx, dy = y - cy;
        data[y * w + x] += amp * Math.exp(-(dx * dx) / (2 * sx * sx) - (dy * dy) / (2 * sy * sy));
      }
    }
  }
  if (o.streak) {
    for (let x = 0; x < w; x++) {
      const y = Math.round(h * 0.2 + x * 0.5);
      for (let d = -1; d <= 1; d++) if (y + d >= 0 && y + d < h) data[(y + d) * w + x] += 90;
    }
  }
  return data;
}

const W = 480, H = 320;

describe('frame measurement', () => {
  it('finds the stars of a clean frame and calls them round', () => {
    const m = measureSyntheticGrid(field(W, H), W, H);
    expect(m.starCount).toBeGreaterThan(80);
    expect(m.elongation).toBeLessThan(1.25);
    expect(m.fwhm).toBeGreaterThan(2.5);
    expect(m.fwhm).toBeLessThan(5);
    expect(m.streak).toBeNull();
  });

  it('reports stretched stars as elongated', () => {
    const m = measureSyntheticGrid(field(W, H, { sigmaX: 3.4, sigmaY: 1.4 }), W, H);
    expect(m.elongation).toBeGreaterThan(1.8);
  });

  it('finds a straight streak, and gives the direction it runs in', () => {
    const m = measureSyntheticGrid(field(W, H, { streak: true, seed: 5 }), W, H);
    expect(m.streak).not.toBeNull();
    // The line climbs half a pixel per pixel: atan(0.5) ≈ 27°.
    expect(Math.abs(m.streak!.angle - 26.6)).toBeLessThanOrEqual(2);
  });

  it('does not take a nebula filament for a streak', () => {
    for (const sigma of [8, 15, 30]) {
      const data = field(W, H, { seed: 7 });
      for (let y = 0; y < H; y++) {
        for (let x = 60; x < W - 60; x++) {
          const d = (y - 80 - 0.4 * x) / Math.hypot(1, 0.4);
          data[y * W + x] += 40 * Math.exp(-(d * d) / (2 * sigma * sigma));
        }
      }
      expect(measureSyntheticGrid(data, W, H).streak).toBeNull();
    }
  });

  it('does not take a glow along a side of the frame for a streak', () => {
    const data = field(W, H, { seed: 8 });
    for (let y = 0; y < H; y++) for (let x = 0; x < 30; x++) data[y * W + x] += 40 * Math.exp(-x / 8);
    expect(measureSyntheticGrid(data, W, H).streak).toBeNull();
  });

  it('does not take stretched stars for a streak', () => {
    expect(measureSyntheticGrid(field(W, H, { sigmaX: 3.4, sigmaY: 1.4, seed: 3 }), W, H).streak).toBeNull();
  });

  it('still finds a streak crossing a nebula, at the streak\'s angle', () => {
    const data = field(W, H, { seed: 9 });
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const d = (y - 80 - 0.4 * x) / Math.hypot(1, 0.4);
        data[y * W + x] += 40 * Math.exp(-(d * d) / (2 * 15 * 15));
      }
    }
    for (let x = 0; x < W; x++) {
      const y = Math.round(250 - x * 0.3);
      for (let d = -1; d <= 1; d++) data[(y + d) * W + x] += 90;
    }
    const m = measureSyntheticGrid(data, W, H);
    expect(m.streak).not.toBeNull();
    // Falling 0.3 px per pixel: 180° − atan(0.3) ≈ 163°.
    expect(Math.abs(m.streak!.angle - 163.3)).toBeLessThanOrEqual(2);
  });

  it('counts far fewer stars through cloud', () => {
    const clear = measureSyntheticGrid(field(W, H, { stars: 120 }), W, H);
    const cloudy = measureSyntheticGrid(field(W, H, { stars: 15, seed: 9 }), W, H);
    expect(cloudy.starCount).toBeLessThan(clear.starCount * 0.4);
  });
});

describe('FITS decode', () => {
  function fits(w: number, h: number, pixels: Int16Array, extra: Record<string, string | number> = {}): Buffer {
    const cards = [
      'SIMPLE  =                    T',
      'BITPIX  =                   16',
      'NAXIS   =                    2',
      `NAXIS1  = ${String(w).padStart(20)}`,
      `NAXIS2  = ${String(h).padStart(20)}`,
      'BZERO   =                32768',
      'BSCALE  =                    1',
      ...Object.entries(extra).map(([k, v]) => `${k.padEnd(8)}= ${typeof v === 'string' ? `'${v}'`.padEnd(20) : String(v).padStart(20)}`),
      'END',
    ].map(c => c.padEnd(80));
    const header = Buffer.from(cards.join('').padEnd(Math.ceil((cards.length * 80) / 2880) * 2880), 'ascii');
    const data = Buffer.alloc(Math.ceil(pixels.length * 2 / 2880) * 2880);
    for (let i = 0; i < pixels.length; i++) data.writeInt16BE(pixels[i], i * 2);
    return Buffer.concat([header, data]);
  }

  function toInt16(data: Float32Array): Int16Array {
    // BZERO 32768: stored = value - 32768.
    return Int16Array.from(data, v => Math.round(v) - 32768);
  }

  it('measures a 16-bit unsigned file the same as the in-memory grid', () => {
    const grid = field(W, H);
    const fromFile = measureFrame(fits(W, H, toInt16(grid)));
    expect(fromFile.width).toBe(W);
    expect(fromFile.starCount).toBeGreaterThan(80);
    expect(fromFile.background).toBeGreaterThan(900);
    expect(fromFile.background).toBeLessThan(1100);
  });

  it('bins a Bayer mosaic to half size', () => {
    const m = measureFrame(fits(W, H, toInt16(field(W, H)), { BAYERPAT: 'RGGB' }));
    expect(m.width).toBe(W / 2);
    expect(m.height).toBe(H / 2);
  });

  it('refuses a file whose pixel data is cut short', () => {
    const full = fits(W, H, toInt16(field(W, H)));
    expect(() => measureFrame(full.subarray(0, full.length - 20000))).toThrow(/shorter|incomplete/i);
  });

  it('refuses a picture too small to mean anything', () => {
    const tiny = new Int16Array(8 * 8).fill(-32000);
    expect(() => measureFrame(fits(8, 8, tiny))).toThrow(/too small/i);
  });

  it('reads pointing from the header', () => {
    const m = measureFrame(fits(W, H, toInt16(field(W, H)), { RA: 83.8, DEC: -5.4 }));
    expect(m.ra).toBeCloseTo(83.8);
    expect(m.dec).toBeCloseTo(-5.4);
  });
});

describe('frame ranking', () => {
  const night = (counts: number[]) => counts.map((starCount, i) => ({
    width: 960, height: 540, starCount, fwhm: 3, elongation: 1.1, orientation: null, background: 1000, noise: 10,
    gradient: 0.02, peakSNR: 40, signal: 5000, streak: null, saturatedFraction: 0, target: null, spots: [],
    rig: { camera: null, focal: null, scale: null }, ra: null, dec: null, id: i,
  }));

  it('marks a frame with far fewer stars than the night as clouds', () => {
    const frames = night([100, 98, 102, 101, 99, 100, 40]);
    const { verdicts } = rankFrames(frames);
    const last = verdicts[verdicts.length - 1];
    expect(last.flags).toContain('clouds');
    expect(last.grade).toBe('bad');
    expect(verdicts[0].flags).toEqual([]);
    expect(verdicts[0].grade).toBe('good');
  });

  it('scores each frame by its point-source signal over noise against the night\'s better frames', () => {
    const frames = night([100, 100, 100, 100, 100, 100, 100, 100]);
    frames[5] = { ...frames[5], signal: 3000 }; // 40 % less light: thin cloud, the star count barely moves
    frames[6] = { ...frames[6], noise: 20 }; // twice the noise: Moon or dawn
    frames[7] = { ...frames[7], fwhm: 4.5 }; // poorer seeing
    const { verdicts } = rankFrames(frames);
    expect(verdicts[0].score).toBe(100);
    expect(verdicts[0].grade).toBe('good');
    expect(verdicts[5].score).toBe(60);
    expect(verdicts[5].flags).toContain('clouds');
    expect(verdicts[5].reasons.find(r => r.flag === 'clouds')).toMatchObject({ percentDimmer: 40 });
    expect(verdicts[6].score).toBe(50);
    expect(verdicts[6].flags).toContain('noisy');
    expect(verdicts[7].score).toBe(67);
    expect(verdicts[7].flags).toContain('soft');
  });

  it('does not call a thin set cloudy: too few frames to compare', () => {
    const { verdicts } = rankFrames(night([100, 100, 40]));
    expect(verdicts[2].flags).not.toContain('clouds');
  });

  // nebulis-app/nebulis#186: deleting the flagged frames raised the night's yardsticks and flagged new ones.
  describe('frames deleted from the night', () => {
    // Ten good frames, one just above the clouds line (65 % of the better frames' signal), four under clouds.
    const signals = [4600, 4700, 4800, 4900, 5000, 5100, 5200, 5300, 5400, 5500, 3500, 1500, 1500, 1500, 1500];
    const frames = night(signals.map(() => 100)).map((m, i) => ({ ...m, signal: signals[i] }));
    const kept = frames.slice(0, 11);
    const cloudy = frames.slice(11);

    it('flags only the cloudy frames at first', () => {
      const { verdicts } = rankFrames(frames);
      expect(verdicts.slice(11).every(v => v.flags.includes('clouds'))).toBe(true);
      expect(verdicts[10].flags).not.toContain('clouds');
    });

    it('without them, the frame on the line would turn cloudy', () => {
      expect(rankFrames(kept).verdicts[10].flags).toContain('clouds');
    });

    it('keeps every grade of the frames left when they still count', () => {
      const before = rankFrames(frames).verdicts.slice(0, 11);
      const after = rankFrames(kept, [], cloudy);
      expect(after.verdicts).toEqual(before);
      expect(after.verdicts).toHaveLength(11);
    });

    it('gives the deleted frames no verdict in a night of several sets', () => {
      const asNight = (ms: typeof frames, filter: string) => ms.map(metrics => ({ filter, exposure: '10s', metrics }));
      const other = asNight(night([100, 100, 100, 100, 100]), 'Ha');
      const ranked = rankNight([...asNight(kept, 'L'), ...other], [], asNight(cloudy, 'L'));
      expect(ranked.verdicts).toHaveLength(16);
      expect(ranked.verdicts[10].flags).not.toContain('clouds');
      // The deleted frames weigh only on their own set.
      expect(ranked.verdicts.slice(11)).toEqual(rankFrames(night([100, 100, 100, 100, 100])).verdicts);
    });
  });

  it('flags a plainly trailed frame as bad and a slight smear as only fair', () => {
    const ref = referenceFor(night([100, 100, 100, 100, 100, 100]));
    const base = night([100])[0];
    const plain = verdictFor({ ...base, elongation: 2.4, orientation: 35 }, ref);
    expect(plain.flags).toContain('trails');
    expect(plain.grade).toBe('bad');
    const slight = verdictFor({ ...base, elongation: 1.5 }, ref);
    expect(slight.flags).toContain('trails');
    expect(slight.grade).not.toBe('bad');
  });

  it('flags a streak without making the frame bad', () => {
    const ref = referenceFor(night([100, 100, 100, 100, 100, 100]));
    const v = verdictFor({ ...night([100])[0], streak: { angle: 27, strength: 0.6 } }, ref);
    expect(v.flags).toEqual(['streak']);
    expect(v.reasons[0]).toEqual({ flag: 'streak', angle: 27 });
    expect(v.grade).toBe('fair');
  });

  it('judges a mosaic frame against its own neighbors, not the whole night', () => {
    // Two fields a long way apart: a dusty one with few stars, a rich one with many.
    const dusty = night([30, 31, 29, 30, 32, 30]).map(m => ({ ...m, ra: 10, dec: 20 }));
    const rich = night([200, 198, 202, 201, 199, 200]).map(m => ({ ...m, ra: 150, dec: 20 }));
    const { verdicts } = rankFrames([...dusty, ...rich]);
    expect(verdicts.every(v => !v.flags.includes('clouds'))).toBe(true);
  });
});

describe('measuring worker lookup', () => {
  const fsMod = require('node:fs') as typeof import('node:fs');
  const osMod = require('node:os') as typeof import('node:os');
  const pathMod = require('node:path') as typeof import('node:path');

  it('uses the .ts worker beside the source, then the bundled .cjs, and unpacks a packaged one to the data folder', async () => {
    const { resolveWorkerFile: find } = await import('../../server/lib/workerFile');
    const resolveWorkerFile = (here: string, dataDir: string) => find(here, dataDir, 'measureWorker', 'frame-worker');
    const root = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'nebulis-worker-'));
    try {
      // Running from source: the TypeScript worker sits beside the module.
      const src = pathMod.join(root, 'src'); fsMod.mkdirSync(src);
      fsMod.writeFileSync(pathMod.join(src, 'measureWorker.ts'), '// worker');
      expect(resolveWorkerFile(src, root)).toBe(pathMod.join(src, 'measureWorker.ts'));

      // A bundle in a real folder: the built worker sits beside it, and wins over a stray .ts.
      const bundle = pathMod.join(root, 'bundle'); fsMod.mkdirSync(bundle);
      fsMod.writeFileSync(pathMod.join(bundle, 'measureWorker.cjs'), '// built');
      expect(resolveWorkerFile(bundle, root)).toBe(pathMod.join(bundle, 'measureWorker.cjs'));

      // A packaged executable: the worker is an asset in the snapshot and is written to the data folder.
      const snap = pathMod.join(root, 'snapshot', 'server');
      fsMod.mkdirSync(pathMod.join(snap, 'assets', 'frame-worker'), { recursive: true });
      fsMod.writeFileSync(pathMod.join(snap, 'assets', 'frame-worker', 'measureWorker.worker'), '// packaged');
      const unpacked = resolveWorkerFile(snap, root);
      expect(unpacked).toMatch(/frame-worker-[0-9a-f]{12}\.cjs$/);
      expect(unpacked && fsMod.readFileSync(unpacked, 'utf8')).toBe('// packaged');
      expect(unpacked && unpacked.startsWith(pathMod.join(root, 'cache'))).toBe(true);

      // Nothing anywhere: no worker, so the caller measures in this thread.
      const empty = pathMod.join(root, 'empty'); fsMod.mkdirSync(empty);
      expect(resolveWorkerFile(empty, root)).toBeNull();
    } finally {
      fsMod.rmSync(root, { recursive: true, force: true });
    }
  });

  // The public mirror has no installers/ folder.
  it.skipIf(!fsMod.existsSync(pathMod.join(__dirname, '..', '..', 'installers', 'macos', 'pkg.config.json'))).each([
    ['frame-worker', 'measureWorker'],
    ['stack-worker', 'stackWorker'],
  ])('every installer builds, stages and embeds %s/%s.worker', async (asset, name) => {
    const { resolveWorkerFile } = await import('../../server/lib/workerFile');
    const repo = pathMod.join(__dirname, '..', '..');
    const read = (file: string) => fsMod.readFileSync(pathMod.join(repo, file), 'utf8');
    const staged = `assets/${asset}/${name}.worker`;
    for (const [config, folder] of [
      ['installers/macos/pkg.config.json', 'mac'], ['installers/macos/pkg-legacy.config.json', 'mac-legacy'], ['installers/windows/pkg.config.json', 'win'],
    ]) {
      // pkg looks for an asset from the folder its config is in, and leaves out one it does not find without a word.
      const embedded = (JSON.parse(read(config)).assets as string[]).map(a => pathMod.resolve(repo, pathMod.dirname(config), a));
      expect(embedded, config).toContain(pathMod.join(repo, 'releases', folder, 'server', staged));
    }
    for (const tsup of ['installers/macos/tsup.config.ts', 'installers/windows/tsup.config.ts']) expect(read(tsup), tsup).toMatch(new RegExp(`\\b${name}: 'server/lib/\\w+/${name}\\.ts'`));
    for (const script of ['scripts/build-mac.mjs', 'scripts/build-win.mjs']) expect(read(script), script).toContain(`['${asset}', '${name}']`);

    const root = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'nebulis-worker-'));
    try {
      const snap = pathMod.join(root, 'snapshot', 'server');
      fsMod.mkdirSync(pathMod.join(snap, 'assets', asset), { recursive: true });
      fsMod.writeFileSync(pathMod.join(snap, staged), `// ${name}`);
      const unpacked = resolveWorkerFile(snap, root, name, asset);
      expect(unpacked && fsMod.readFileSync(unpacked, 'utf8')).toBe(`// ${name}`);
    } finally {
      fsMod.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('measuring off the main thread', () => {
  const fsMod = require('node:fs') as typeof import('node:fs');
  const pathMod = require('node:path') as typeof import('node:path');
  const fixture = pathMod.join(__dirname, '..', 'fixtures', 'frame-analysis', 'clean.fits');

  it('returns the same measurement as measuring in this thread, and survives a worker that cannot start', async () => {
    const { measureOffThread, resetMeasureWorker } = await import('../../server/lib/frameAnalysis/measureOffThread');
    resetMeasureWorker();
    const direct = measureFrame(fsMod.readFileSync(fixture));
    // Under vitest the worker's TypeScript cannot be loaded, which is exactly the "worker cannot run here" case:
    // the job must still be answered, in this thread, with the same numbers.
    const viaWorkerOrFallback = await measureOffThread(fixture);
    expect(viaWorkerOrFallback).toEqual(direct);
    // And again: after giving up on the worker, it keeps answering.
    expect(await measureOffThread(fixture)).toEqual(direct);
    resetMeasureWorker();
  });

  it('reports an unreadable file as unreadable', async () => {
    const { measureOffThread, resetMeasureWorker } = await import('../../server/lib/frameAnalysis/measureOffThread');
    resetMeasureWorker();
    await expect(measureOffThread(pathMod.join(__dirname, 'does-not-exist.fits'))).rejects.toThrow();
    resetMeasureWorker();
  });
});

describe('isFrameKept', () => {
  const verdict = (grade: 'good' | 'fair' | 'bad') => ({ score: 50, grade, flags: [], reasons: [] });
  it('follows the grade: only a bad frame is out', () => {
    expect(isFrameKept(null, verdict('good'))).toBe(true);
    expect(isFrameKept(null, verdict('fair'))).toBe(true);
    expect(isFrameKept(null, verdict('bad'))).toBe(false);
  });
  it('keeps a frame that has not been measured', () => {
    expect(isFrameKept(null, null)).toBe(true);
  });
  it("lets the user's call win either way", () => {
    expect(isFrameKept('keep', verdict('bad'))).toBe(true);
    expect(isFrameKept('reject', verdict('good'))).toBe(false);
    expect(isFrameKept('reject', null)).toBe(false);
  });
  it('leaves out a frame the telescope would not stack, however well it scored, unless the user keeps it', () => {
    expect(isFrameKept(null, verdict('good'), true)).toBe(false);
    expect(isFrameKept(null, null, true)).toBe(false);
    expect(isFrameKept('keep', verdict('good'), true)).toBe(true);
  });
});

describe('isTelescopeRejectedFrame', () => {
  it('knows the DWARF and Seestar spellings', () => {
    expect(isTelescopeRejectedFrame('failed_M 45_15s60_Astro_20261122-213100521_23C.fits')).toBe(true);
    expect(isTelescopeRejectedFrame('Light_M106_10.0s_IRCUT_failed_20261222-035506.fit')).toBe(true);
  });
  it('leaves other names alone, including a file of the user\'s own with "failed" in it', () => {
    expect(isTelescopeRejectedFrame('M 45_15s60_Astro_20261122-213045527_22C.fits')).toBe(false);
    expect(isTelescopeRejectedFrame('Light_M106_10.0s_IRCUT_20261222-035506.fit')).toBe(false);
    expect(isTelescopeRejectedFrame('M31_failed_stack_retry.fits')).toBe(false);
  });
});

describe('focalGroups', () => {
  it('puts focal lengths within 5 % of the group\'s shortest together, wherever they fall', () => {
    const of = focalGroups([609, 610, 635, 640, 1200, 1000]);
    expect(of(609)).toBe(609);
    expect(of(610)).toBe(609);
    expect(of(635)).toBe(609); // 4.3 % above 609
    expect(of(640)).toBe(640); // 5.1 % above 609: a new group
    expect(of(1000)).toBe(1000);
    expect(of(1200)).toBe(1200);
  });

  it('leaves a length it was not given as it is', () => {
    expect(focalGroups([])(250)).toBe(250);
  });
});
