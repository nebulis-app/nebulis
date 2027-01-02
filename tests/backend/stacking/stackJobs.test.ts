import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(root, 'nebulis-stack-jobs-'));
  return {
    network: false, free: null as number | null, gone: false, progress: null as ((stage: string, done: number, work: string) => void) | null,
    before: null as ((frames: string[]) => void | Promise<void>) | null, after: null as (() => void) | null,
    solver: false, solution: null as object | null, solved: [] as object[], starts: [] as string[], running: 0, most: 0,
  };
});

vi.mock('../../../server/lib/libraryPath', async original => {
  const real = await original<typeof import('../../../server/lib/libraryPath')>();
  return { ...real, isNetworkLocation: () => h.network, isLibraryAvailable: () => (h.gone ? Promise.resolve(false) : real.isLibraryAvailable()) };
});
vi.mock('../../../server/lib/archive/archiveSpace', async original => ({ ...await original<object>(), availableBytes: () => Promise.resolve(h.free) }));
vi.mock('../../../server/lib/annotate/astap', async original => {
  const real = await original<typeof import('../../../server/lib/annotate/astap')>();
  return {
    ...real, getSolverStatus: () => ({ ready: h.solver }),
    solve: (input: object) => { h.solved.push(input); return h.solution ? Promise.resolve(h.solution) : Promise.reject(new real.SolveFailedError('none', 'no-solution')); },
  };
});
// The real engine, with a place to step in before and after it.
vi.mock('../../../server/lib/stacking/engine', async original => {
  const real = await original<typeof import('../../../server/lib/stacking/engine')>();
  const runStack: typeof real.runStack = async (input, hooks) => {
    h.starts.push(input.frames[0].path);
    h.most = Math.max(h.most, ++h.running);
    try {
      await h.before?.(input.frames.map(f => f.path));
      const report = await real.runStack(input, {
        ...hooks, progress: (stage, done, total) => { h.progress?.(stage, done, input.output.replace(/stack\.fit$/, "")); hooks.progress(stage, done, total); },
      });
      h.after?.();
      return report;
    } finally { h.running--; }
  };
  return { ...real, defaultWorkers: () => 2, runStack };
});

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import db from '../../../server/lib/db';
import { acquireLibraryLock } from '../../../server/lib/libraryBusy';
import { getIntegrationBreakdownAsync } from '../../../server/lib/library/integration';
import { recordLibraryFile } from '../../../server/lib/library/libraryFiles';
import { deleteLocalObject, stmts } from '../../../server/lib/library/objects';
import { getAllProcessedImagesForObject } from '../../../server/lib/library/processed';
import { getProcessingRunsForObject } from '../../../server/lib/library/processingRuns';
import { log } from '../../../server/lib/logger';
import { LIBRARY_DIR } from '../../../server/lib/paths';
import { cancelStack, getStack, listStacks, recoverStacksOnBoot, spaceNeeded, startStacks } from '../../../server/lib/stacking/stackJobs';
import { planStacks, type StackSpec } from '../../../server/lib/stacking/stackPlan';
import { insertRun, markRunning, type StackRun } from '../../../server/lib/stacking/stackStore';
import { StackingError } from '../../../server/lib/stacking/types';
import { updateSettingsData } from '../../../server/lib/telescopes';
import { readFloatFits, SyntheticSky } from './syntheticSky';

const A = '2026-09-05', B = '2026-09-07';
const STACKS = path.join(process.env.DATA_DIR!, 'stacks');
const sky = new SyntheticSky({ width: 240, height: 160, stars: 60, seed: 11 });
let count = 0;

/** An object with six frames over two nights, all of one stack. */
function object(frames = 6, header: Record<string, number> = {}): string {
  const id = `NGC${100 + ++count}`, dir = path.join(LIBRARY_DIR, id);
  stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, id, id, null, null, null, null, null, null, null);
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < frames; i++) {
    const night = i < frames / 2 ? A : B;
    const name = `Light_${id}_10.0s_LP_${night.replaceAll('-', '')}-2200${String(i).padStart(2, '0')}.fit`;
    sky.writeFrame(path.join(dir, name), { degrees: i, dx: i, dy: -i }, { bayer: 'GRBG', noiseSeed: i, header });
    recordLibraryFile({ objectId: id, folderName: id, fileName: name, role: 'sub', captureDate: night, captureTime: '223000' });
  }
  return id;
}
/** An object whose frames all share one night but have two gains, one brighter and noisier than the other. */
function mixedGainObject(bright = 6, dim = 4): string {
  const id = `NGC${100 + ++count}`, dir = path.join(LIBRARY_DIR, id);
  stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, id, id, null, null, null, null, null, null, null);
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < bright + dim; i++) {
    const high = i >= bright, gain = high ? 200 : 126;
    const name = `Light_${id}_10.0s_LP_${A.replaceAll('-', '')}-2200${String(i).padStart(2, '0')}.fit`;
    sky.writeFrame(path.join(dir, name), { degrees: i, dx: i, dy: -i }, {
      bayer: 'GRBG', noiseSeed: i, header: { GAIN: gain },
      brightness: high ? 0.25 : 1, sky: high ? 400 : 1000, noise: high ? 18 : 30,
    });
    recordLibraryFile({ objectId: id, folderName: id, fileName: name, role: 'sub', captureDate: A, captureTime: '223000' });
  }
  return id;
}
const originals = (id: string): string[] => fs.readdirSync(path.join(LIBRARY_DIR, id)).filter(f => f.endsWith('.fit')).sort().map(f => path.join(LIBRARY_DIR, id, f));
const sums = (files: string[]): string[] => files.map(f => `${fs.statSync(f).mtimeMs} ${crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')}`);
async function specs(id: string): Promise<StackSpec[]> { return (await planStacks(id, [A, B])).stacks; }
async function start(id: string): Promise<StackRun> { return (await startStacks(id, [A, B], (await specs(id)).map(s => s.id), 'auto'))[0]; }
async function ended(run: StackRun): Promise<StackRun> {
  await vi.waitFor(() => { expect(['queued', 'running']).not.toContain(getStack(run.id)!.state); }, { timeout: 20000, interval: 20 });
  await vi.waitFor(() => { expect(fs.existsSync(path.join(STACKS, run.id))).toBe(false); }, { timeout: 5000, interval: 20 });
  return getStack(run.id)!;
}
/** Nothing of a run that did not finish may stay behind. */
function expectNothingLeft(id: string): void {
  expect(getAllProcessedImagesForObject(id)).toEqual([]);
  const left = (fs.existsSync(STACKS) ? fs.readdirSync(STACKS) : []).filter(f => f !== 'masters');
  expect(left).toEqual([]);
  const dir = path.join(LIBRARY_DIR, id, 'processed');
  if (fs.existsSync(dir)) expect(fs.readdirSync(dir)).toEqual([]);
}

beforeAll(() => {
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  updateSettingsData({ groupObservingNights: true });
});
beforeEach(() => { Object.assign(h, { network: false, free: null, gone: false, progress: null, before: null, after: null, solver: false, solution: null, solved: [], starts: [], most: 0 }); });
afterEach(() => { for (const r of listStacks()) cancelStack(r.id); });

describe('stacks of an object', () => {
  it('saves the stack to Processed and links its nights', async () => {
    const id = object();
    const run = await ended(await start(id));
    expect(run).toMatchObject({ state: 'done', error: null, nights: [A, B], filter: 'LP', rejection: 'auto' });
    const [image] = getAllProcessedImagesForObject(id);
    expect(image).toMatchObject({ id: run.processedId, source: 'nebulis-stack', date: B, filename: `${id} stack LP 6x10s ${B}.fit`, runDates: [A, B] });
    const file = readFloatFits(path.join(LIBRARY_DIR, image.path));
    expect([file.width, file.height, file.planes.length]).toEqual([240, 160, 3]);
    expect(file.header.FILTER).toContain('LP');
    expect(run.report).toMatchObject({ framesUsed: 6, framesTotal: 6, exposureSec: 60, leftOut: [], width: 240, height: 160, solved: false, calibration: { dark: 'missing', flat: 'missing', bias: 'missing' } });
    expect(run.report!.stars.length).toBeGreaterThan(8);
    expect(run.report!.fwhmPx).toBeGreaterThan(2);
    expect(run.report!.fwhmPx).toBeLessThan(7);
    expect(run.startedAt && run.finishedAt).toBeTruthy();
  });

  it('combines frames of different gains when asked, judging each gain on its own', async () => {
    const id = mixedGainObject();
    expect((await planStacks(id, [A])).stacks).toHaveLength(2);
    const [spec] = (await planStacks(id, [A], { combineGains: true })).stacks;
    expect(spec).toMatchObject({ gain: null, gains: [126, 200], combineGains: true, totalFrames: 10 });
    const run = await ended((await startStacks(id, [A], [spec.id], 'auto', { combineGains: true }))[0]);
    expect(run).toMatchObject({ state: 'done', error: null, combineGains: true, nights: [A] });
    expect(run.report).toMatchObject({ framesUsed: 10, framesTotal: 10, leftOut: [], exposureSec: 100 });
    expect(getAllProcessedImagesForObject(id)).toHaveLength(1);
  });

  it('leaves integration time, originals and the processed status as they were', async () => {
    const id = object(), files = originals(id), before = sums(files), time = await getIntegrationBreakdownAsync(id);
    expect((await ended(await start(id))).state).toBe('done');
    expect(sums(files)).toEqual(before);
    expect(await getIntegrationBreakdownAsync(id)).toEqual(time);
    expect(stmts.getObject.get(id)!.processingStatus).toBe('unprocessed');
  });

  it('runs one at a time, in order', async () => {
    const ids = [object(), object(), object()];
    const runs = []; for (const id of ids) runs.push(await start(id));
    for (const r of runs) expect((await ended(r)).state).toBe('done');
    expect(h.most).toBe(1);
    expect(h.starts.map(f => path.basename(path.dirname(f)))).toEqual(ids);
  });

  it('returns the run already waiting or running for the same stack and nights', async () => {
    const id = object();
    const [a, b] = await Promise.all([start(id), start(id)]);
    expect(b.id).toBe(a.id);
    expect(listStacks(id)).toHaveLength(1);
    await ended(a);
    const again = await start(id);
    expect(again.id).not.toBe(a.id);
    await ended(again);
    expect(getAllProcessedImagesForObject(id).map(p => p.filename).sort()).toEqual([`${id} stack LP 6x10s ${B} (2).fit`, `${id} stack LP 6x10s ${B}.fit`]);
  });

  it('cancels a queued run and a running one', async () => {
    const first = object(), second = object();
    let reached!: () => void;
    const running = new Promise<void>(r => { reached = r; });
    h.before = () => { reached(); };
    const a = await start(first), b = await start(second);
    await running;
    expect(cancelStack(b.id)!.state).toBe('canceled');
    expect(cancelStack(a.id)!.state).toBe('canceled');
    expect(await ended(a)).toMatchObject({ state: 'canceled', stage: null, report: null });
    expect(getStack(b.id)!.state).toBe('canceled');
    expect(h.starts).toHaveLength(1);
    expectNothingLeft(first);
    expectNothingLeft(second);
    // Canceling one that has ended changes nothing.
    h.before = null;
    const done = await ended(await start(first));
    expect(cancelStack(done.id)!.state).toBe('done');
    expect(cancelStack('nope')).toBeNull();
  });

  it('marks a run cut off by a restart as interrupted and clears its work folder', async () => {
    const id = object(), [spec] = await specs(id);
    const run = insertRun(id, spec, 'auto');
    markRunning(run.id);
    fs.mkdirSync(path.join(STACKS, run.id), { recursive: true });
    fs.writeFileSync(path.join(STACKS, run.id, 'stack.fit.part'), 'x');
    const masters = path.join(STACKS, 'masters'), fresh = path.join(masters, 'dark-new.fit'), old = path.join(masters, 'dark-old.fit');
    fs.mkdirSync(masters, { recursive: true });
    for (const f of [fresh, old]) fs.writeFileSync(f, 'x');
    fs.utimesSync(old, new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'));
    recoverStacksOnBoot();
    expect(getStack(run.id)).toMatchObject({ state: 'interrupted', stage: null });
    expect(fs.existsSync(path.join(STACKS, run.id))).toBe(false);
    expect([fs.existsSync(fresh), fs.existsSync(old)]).toEqual([true, false]);
  });

  it('copies frames to the work folder only for a network library', async () => {
    const id = object();
    let seen: string[] = [];
    h.before = frames => { seen = frames; };
    await ended(await start(id));
    expect(seen.every(f => f.startsWith(LIBRARY_DIR))).toBe(true);
    h.network = true;
    const run = await start(id);
    expect((await ended(run)).report).toMatchObject({ framesUsed: 6, leftOut: [] });
    expect(seen.every(f => f.startsWith(path.join(STACKS, run.id)))).toBe(true);
    expect(run.report?.reference ?? getStack(run.id)!.report!.reference).toMatch(/^Light_/);
  });

  it('copies a frame again when the share drops for a moment, and leaves none out', async () => {
    const id = object(), real = fs.promises.copyFile, failed = new Set<string>();
    h.network = true;
    const copy = vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (from, to) => {
      if (!failed.has(String(from))) { failed.add(String(from)); throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }); }
      await real(from, to);
    });
    try {
      expect(await ended(await start(id))).toMatchObject({ state: 'done', report: { framesUsed: 6, leftOut: [] } });
      expect(failed.size).toBe(6);
    } finally { copy.mockRestore(); }
  });

  it('leaves out and logs a frame that cannot be copied after three tries', async () => {
    const id = object(), bad = originals(id)[3], real = fs.promises.copyFile, warned = vi.spyOn(log, 'warn');
    h.network = true;
    let tries = 0;
    const copy = vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (from, to) => {
      if (String(from) === bad) { tries++; throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }); }
      await real(from, to);
    });
    try {
      const run = await ended(await start(id));
      expect(run).toMatchObject({ state: 'done', report: { framesUsed: 5 } });
      expect(run.report?.leftOut).toHaveLength(1);
      expect(tries).toBe(3);
      expect(warned).toHaveBeenCalledWith(expect.objectContaining({ frame: path.basename(bad) }), expect.stringContaining('could not be copied'));
    } finally { copy.mockRestore(); warned.mockRestore(); }
  });

  it('refuses to start without room, with noSpace', async () => {
    const id = object(), [spec] = await specs(id);
    h.free = spaceNeeded(spec, false) - 1;
    await expect(start(id)).rejects.toMatchObject({ code: 'noSpace' });
    expect(listStacks(id)).toEqual([]);
    expect(spaceNeeded(spec, true)).toBeGreaterThan(spaceNeeded(spec, false));
  });

  it('refuses a stack with fewer than five frames', async () => {
    await expect(start(object(4))).rejects.toMatchObject({ code: 'tooFewFrames' });
  });

  it('keeps how many frames could not be read with the failure', async () => {
    const id = object(), files = originals(id);
    h.before = () => { for (const f of files) fs.truncateSync(f, 100); };
    const { state, error } = await ended(await start(id));
    expect({ state, error }).toEqual({
      state: 'failed',
      error: { code: 'tooFewFrames', detail: `0 of ${files.length}`, frames: { usable: 0, unreadable: files.length, total: files.length } },
    });
    expectNothingLeft(id);
  });

  it('fails with noSpace or frameGone halfway: nothing in Processed, no .part, no work folder', async () => {
    const id = object();
    h.after = () => { throw new StackingError('noSpace', 'ENOSPC'); };
    expect(await ended(await start(id))).toMatchObject({ state: 'failed', error: { code: 'noSpace', detail: 'ENOSPC' } });
    expectNothingLeft(id);
    const [gone] = originals(id);
    h.after = () => { fs.rmSync(gone); };
    expect(await ended(await start(id))).toMatchObject({ state: 'failed', error: { code: 'frameGone', detail: path.basename(gone) } });
    expectNothingLeft(id);
  });

  it('says the library is unreachable when its drive goes while stars are being found', async () => {
    const id = object(), dir = path.join(LIBRARY_DIR, id);
    h.before = () => { h.gone = true; fs.renameSync(dir, `${dir}-away`); };
    expect(await ended(await start(id))).toMatchObject({ state: 'failed', error: { code: 'libraryUnreachable' } });
    expectNothingLeft(id);
  });

  it('says the library is unreachable when its drive goes while the result is being made', async () => {
    const id = object(), files = originals(id);
    h.progress = (stage, done) => { if (stage === 'stacking' && done === 0) { h.gone = true; for (const f of files) fs.truncateSync(f, 2880); } };
    expect(await ended(await start(id))).toMatchObject({ state: 'failed', error: { code: 'libraryUnreachable' } });
    expectNothingLeft(id);
  });

  it('fails with writeFailed when the result cannot be written, and tells no path of the server', async () => {
    const id = object();
    h.progress = (stage, done, work) => { if (stage === 'stacking' && done === 0) fs.chmodSync(path.join(work, 'stack.fit.part'), 0o444); };
    expect(await ended(await start(id))).toMatchObject({ state: 'failed', error: { code: 'writeFailed', detail: 'EACCES' } });
    expectNothingLeft(id);
  });

  it('names the frame but not its folder when one cannot be read', async () => {
    const id = object(), [first] = originals(id);
    h.after = () => { throw new StackingError('frameGone', `${path.basename(first)}: ENOENT: no such file or directory, open '${first}'`); };
    expect((await ended(await start(id))).error).toEqual({ code: 'frameGone', detail: `${path.basename(first)}: ENOENT` });
    h.after = () => { throw new Error(`Cannot find module '${first}'`); };
    expect((await ended(await start(id))).error).toEqual({ code: 'internal', detail: null });
  });

  it('stops copying at once when the disk fills up, and leaves no work folder', async () => {
    const id = object(12);
    h.network = true;
    const real = fs.promises.copyFile;
    let copies = 0;
    const copy = vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (from, to) => {
      if (++copies === 1) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
      await new Promise(r => { setTimeout(r, 150); });
      await real(from, to);
    });
    try {
      const run = await ended(await start(id));
      expect(run).toMatchObject({ state: 'failed', error: { code: 'noSpace', detail: 'ENOSPC' } });
      await new Promise(r => { setTimeout(r, 700); });
      expect(copies).toBeLessThanOrEqual(4);
      expectNothingLeft(id);
    } finally { copy.mockRestore(); }
  });

  it('fails with frameChanged when a frame was rewritten during the run', async () => {
    const id = object(), file = originals(id)[2];
    h.after = () => { fs.appendFileSync(file, Buffer.alloc(2880)); };
    expect(await ended(await start(id))).toMatchObject({ state: 'failed', error: { code: 'frameChanged', detail: path.basename(file) } });
    expectNothingLeft(id);
  });

  it('fails with objectGone when the object was deleted meanwhile', async () => {
    const id = object();
    h.solver = true;
    // After the frames were checked, just before saving.
    h.solution = null;
    h.after = () => { db.prepare('UPDATE libraryObjects SET deleted = 1 WHERE objectId = ?').run(id); };
    expect(await ended(await start(id))).toMatchObject({ state: 'failed', error: { code: 'objectGone' } });
    expectNothingLeft(id);
    await deleteLocalObject(id);
  });

  it('writes the sky position into the stack when it is solved', async () => {
    const id = object();
    Object.assign(h, { solver: true, solution: { crval1: 83.5, crval2: -5.25, crpix1: 120.5, crpix2: 80.5, cd: { cd11: -1e-3, cd12: 0, cd21: 0, cd22: 1e-3 }, width: 240, height: 160 } });
    const run = await ended(await start(id));
    expect(run.report!.solved).toBe(true);
    expect(h.solved).toEqual([expect.objectContaining({ kind: 'fits', width: 240, height: 160 })]);
    const { header } = readFloatFits(path.join(LIBRARY_DIR, getAllProcessedImagesForObject(id)[0].path));
    expect([Number(header.CRVAL1), Number(header.CRVAL2), Number(header.CD1_1)]).toEqual([83.5, -5.25, -1e-3]);
  });

  it('copies where the telescope pointed, so another program can solve a stack that was not', async () => {
    const id = object(6, { RA: 185.09583, DEC: 47.164167 });
    const run = await ended(await start(id));
    expect(run.report!.solved).toBe(false);
    const { header } = readFloatFits(path.join(LIBRARY_DIR, getAllProcessedImagesForObject(id)[0].path));
    expect(Number(header.RA)).toBeCloseTo(185.09583, 6);
    expect(Number(header.DEC)).toBeCloseTo(47.164167, 6);
  });

  it('saves the stack even when plate solving fails, with solved false', async () => {
    h.solver = true;
    const run = await ended(await start(object()));
    expect(h.solved).toHaveLength(1);
    expect(run).toMatchObject({ state: 'done', report: { solved: false } });
  });

  it('waits for an import to finish before saving', async () => {
    const id = object(), release = acquireLibraryLock('import')!;
    const run = await start(id);
    await vi.waitFor(() => { expect(getStack(run.id)!.stage).toBe('saving'); }, { timeout: 20000, interval: 20 });
    await new Promise(r => { setTimeout(r, 300); });
    expect(getAllProcessedImagesForObject(id)).toEqual([]);
    release();
    expect((await ended(run)).state).toBe('done');
    expect(getProcessingRunsForObject(id)).toHaveLength(1);
  });

  it('can be canceled while it waits to save', async () => {
    const id = object(), release = acquireLibraryLock('import')!;
    const run = await start(id);
    await vi.waitFor(() => { expect(getStack(run.id)!.stage).toBe('saving'); }, { timeout: 20000, interval: 20 });
    cancelStack(run.id);
    expect((await ended(run)).state).toBe('canceled');
    release();
    expectNothingLeft(id);
  });
});
