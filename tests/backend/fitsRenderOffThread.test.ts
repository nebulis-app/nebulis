import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ onMain: [] as number[], worker: true }));

// Only this thread sees the mock. A worker loads the real module for itself.
vi.mock('../../server/lib/fitsRender', async original => {
  const real = await original<typeof import('../../server/lib/fitsRender')>();
  return { ...real, renderFits: (...args: Parameters<typeof real.renderFits>) => { h.onMain.push(args[0].length); return real.renderFits(...args); } };
});
vi.mock('../../server/lib/workerFile', async original => {
  const real = await original<typeof import('../../server/lib/workerFile')>();
  return { ...real, resolveWorkerFile: (...args: Parameters<typeof real.resolveWorkerFile>) => (h.worker ? real.resolveWorkerFile(...args) : null) };
});

import sharp from 'sharp';
import { fitsThumbnailPath, generateFitsThumbnail } from '../../server/lib/fitsThumbnail';
import { createFloatFits, openFloatFits } from '../../server/lib/stacking/fitsWriter';

let dir = '';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-render-')); Object.assign(h, { onMain: [], worker: true }); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function stackFile(name: string, width: number, height: number): string {
  const file = path.join(dir, name), plane = Float32Array.from({ length: width * height }, (_, i) => 1000 + (i % 97));
  createFloatFits(file, { width, height, planes: 3 }, []);
  const out = openFloatFits(file);
  try { for (let c = 0; c < 3; c++) out.writeRect(c, { x: 0, y: 0, width, height }, plane); } finally { out.close(); }
  return file;
}

describe('the picture of a large stack', { timeout: 30_000 }, () => {
  it.each(['thumb', 'preview'] as const)('is drawn away from the main thread (%s)', async tier => {
    const file = stackFile('M42 stack 10x10s.fit', 1080, 1920);
    await generateFitsThumbnail(file, tier);
    const size = tier === 'thumb' ? 256 : 1024;
    expect(await sharp(fitsThumbnailPath(file, tier)).metadata()).toMatchObject({ width: size * 1080 / 1920, height: size });
    expect(h.onMain).toEqual([]);
  });
  it('is the same picture the main thread draws, which still draws it when no worker can start', async () => {
    const file = stackFile('M42 stack 10x10s.fit', 1080, 1920);
    await generateFitsThumbnail(file, 'preview');
    const inWorker = fs.readFileSync(fitsThumbnailPath(file, 'preview'));
    fs.rmSync(fitsThumbnailPath(file, 'preview'));
    h.worker = false;
    await generateFitsThumbnail(file, 'preview');
    expect(h.onMain).toHaveLength(1);
    expect(fs.readFileSync(fitsThumbnailPath(file, 'preview')).equals(inWorker)).toBe(true);
  });
  it('reports a broken file as before', async () => {
    const file = stackFile('M42 stack 10x10s.fit', 1080, 1920);
    fs.truncateSync(file, 12_000_000);
    await expect(generateFitsThumbnail(file)).rejects.toThrow(/truncated/);
  });
  it('is not worth a worker for a small file', async () => {
    await generateFitsThumbnail(stackFile('small stack.fit', 300, 200));
    expect(h.onMain).toHaveLength(1);
  });
});
