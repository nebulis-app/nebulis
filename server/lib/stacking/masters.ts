/** Builds the master dark and flat for a set of lights, once for the same files. The pixel work is in the workers. */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { MasterSource } from './calibrate.js';
import { createFloatFits } from './fitsWriter.js';
import { tilesOf } from './tileGrid.js';
import { StackingError, type CalibrationMasters, type FrameInfo } from './types.js';
import type { WorkerPool } from './workerPool.js';

export interface MasterInput { darks: string[]; flats: string[]; flatDarks: string[]; bias: string[] }
export type CalibrationWarning = 'darkSize' | 'flatSize' | 'flatUnusable' | 'calibrationUnreadable';

/** Raise when the same files would give a different master. */
const VERSION = 1;
const TILE = 256;

interface Usable extends MasterSource { info: FrameInfo; stamp: string }

/**
 * A dark holds the bias already, so the bias is used for flats, and for lights that have no dark. Flat darks come before the
 * bias for flats. What cannot be used is left out with a warning; the stack goes on without it.
 */
export async function buildMasters(
  input: MasterInput, light: FrameInfo, dir: string, pool: WorkerPool, signal: AbortSignal,
): Promise<CalibrationMasters & { warnings: CalibrationWarning[] }> {
  const warnings = new Set<CalibrationWarning>();

  const usable = async (files: string[], wrongSize: CalibrationWarning): Promise<Usable[]> => {
    const found = await pool.map([...files].sort(), async (file): Promise<Usable | null> => {
      try {
        const [info, stat] = await Promise.all([pool.run('info', { path: file }), fs.promises.stat(file)]);
        if (info.width !== light.width || info.height !== light.height) { warnings.add(wrongSize); return null; }
        const flip = info.rowOrder !== null && light.rowOrder !== null && info.rowOrder !== light.rowOrder;
        return { path: file, info, flip, scale: 1, stamp: `${file}|${stat.size}|${stat.mtimeMs}` };
      } catch (err) {
        if (signal.aborted || (err instanceof StackingError && err.code === 'internal')) throw err;
        warnings.add('calibrationUnreadable');
        return null;
      }
    });
    signal.throwIfAborted();
    return found.filter(f => f !== null);
  };

  /** The finished file's name says what went into it, so a master that is there is the right one. */
  const build = async (kind: 'dark' | 'flat', sources: Usable[], subtract: string | null): Promise<string | null> => {
    const what = [VERSION, kind, light.width, light.height, light.rowOrder, kind === 'flat' ? light.bayer : null, subtract && path.basename(subtract), sources.map(s => s.stamp)];
    const file = path.join(dir, `${kind}-${crypto.createHash('sha1').update(JSON.stringify(what)).digest('hex').slice(0, 16)}.fit`);
    if (fs.existsSync(file)) return file;
    await fs.promises.mkdir(dir, { recursive: true });
    const part = `${file}.part`;
    try {
      const scaled = kind === 'flat' ? await evenFlats(sources, subtract, pool) : { sources, subtract };
      if (scaled.sources.length === 0) return null;
      createFloatFits(part, { width: light.width, height: light.height, planes: 1 }, []);
      await pool.map(tilesOf(light.width, light.height, TILE), rect =>
        pool.run('masterTile', { rect, sources: scaled.sources.map(({ path: p, flip, scale }) => ({ path: p, flip, scale })), subtract: scaled.subtract, output: part }));
      if (kind === 'flat' && !await pool.run('finishFlat', { path: part, pattern: light.bayer })) return null;
      signal.throwIfAborted();
      await fs.promises.rename(part, file);
      return file;
    } finally {
      await fs.promises.rm(part, { force: true });
    }
  };

  const darks = await usable(input.darks, 'darkSize');
  const needsBias = darks.length === 0 || (input.flats.length > 0 && input.flatDarks.length === 0);
  const bias = needsBias ? await usable(input.bias, 'darkSize') : [];
  const biasMaster = bias.length > 0 ? await build('dark', bias, null) : null;
  const dark = darks.length > 0 ? await build('dark', darks, null) : biasMaster;

  const flats = await usable(input.flats, 'flatSize');
  let flat: string | null = null;
  if (flats.length > 0) {
    const flatDarks = await usable(input.flatDarks, 'flatSize');
    flat = await build('flat', flats, flatDarks.length > 0 ? await build('dark', flatDarks, null) : biasMaster);
    if (!flat) warnings.add('flatUnusable');
  }
  return { dark, flat, warnings: [...warnings] };
}

/**
 * Brings every flat to one level, so twilight flats of different brightness can be averaged and an outlier is an outlier.
 * A float flat with a tiny level was scaled to 1 by another program: nothing is taken off it.
 */
async function evenFlats(flats: Usable[], subtract: string | null, pool: WorkerPool): Promise<{ sources: Usable[]; subtract: string | null }> {
  const level = async (f: Usable, less: string | null): Promise<number> => (await pool.run('level', { source: { path: f.path, flip: f.flip, scale: 1 }, subtract: less })).median[0];
  const first = await level(flats[0], null);
  const less = flats[0].info.bitpix < 0 && first < 10 ? null : subtract;
  const levels = await pool.map(flats, f => level(f, less));
  return { subtract: less, sources: flats.flatMap((f, i) => (levels[i] > 0 ? [{ ...f, scale: 1 / levels[i] }] : [])) };
}
