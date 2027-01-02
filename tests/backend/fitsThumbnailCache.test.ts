import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import {
  fitsThumbnailIsStale,
  generateFitsThumbnail,
  fitsThumbnailPath,
} from '../../server/lib/fitsThumbnail';

/**
 * A FITS file keeps its name when it is downloaded again, so the render beside it has to be checked
 * against the file, not just for its own existence. Before this, `.thumbs/<name>.v4.jpg` was created
 * once and served forever: a frame re-downloaded over a wrong or partial copy kept showing the old
 * picture, on every client, until the folder was deleted by hand.
 */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-fitscache-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

/** 16-bit mono FITS whose pixels run one way or the other, so two files render differently. */
function fits(reversed: boolean, size = 64): Buffer {
  const cards = [
    'SIMPLE  =                    T',
    'BITPIX  =                   16',
    'NAXIS   =                    2',
    `NAXIS1  = ${String(size).padStart(20)}`,
    `NAXIS2  = ${String(size).padStart(20)}`,
    'END',
  ].map(c => c.padEnd(80));
  const header = Buffer.from(cards.join('').padEnd(2880), 'ascii');
  const data = Buffer.alloc(2880 * Math.ceil((size * size * 2) / 2880));
  for (let i = 0; i < size * size; i++) {
    const v = reversed ? (size * size - i) % 60000 : (i * 37) % 60000;
    data.writeInt16BE(v - 32768, 2 * i);
  }
  return Buffer.concat([header, data]);
}

describe('FITS thumbnail cache', () => {
  it('treats a missing render as stale and a missing source as not its business', async () => {
    const dir = fs.mkdtempSync(path.join(root, 'missing-'));
    const fitsPath = path.join(dir, 'frame.fit');
    fs.writeFileSync(fitsPath, fits(false));
    expect(await fitsThumbnailIsStale(fitsPath)).toBe(true);

    await generateFitsThumbnail(fitsPath);
    expect(await fitsThumbnailIsStale(fitsPath)).toBe(false);

    fs.unlinkSync(fitsPath);
    // The route stats the source and reports the read error; re-rendering a file that is gone could
    // only throw.
    expect(await fitsThumbnailIsStale(fitsPath)).toBe(false);
  });

  it('redraws the picture when the FITS is replaced in place under the same name', async () => {
    const dir = fs.mkdtempSync(path.join(root, 'replaced-'));
    const fitsPath = path.join(dir, 'sub_00001_M 45_20.0s_IRCUT_20261108-213926.fit');
    const thumbPath = fitsThumbnailPath(fitsPath);

    fs.writeFileSync(fitsPath, fits(false));
    await generateFitsThumbnail(fitsPath);
    const before = fs.readFileSync(thumbPath);

    // A fresh download lands on the same name with different pixels.
    fs.writeFileSync(fitsPath, fits(true));
    expect(await fitsThumbnailIsStale(fitsPath, thumbPath)).toBe(true);

    await generateFitsThumbnail(fitsPath);
    const after = fs.readFileSync(thumbPath);
    expect(after.equals(before)).toBe(false);
    expect(await fitsThumbnailIsStale(fitsPath, thumbPath)).toBe(false);
  });

  it('does not re-render forever when the telescope clock put the frame in the future', async () => {
    const dir = fs.mkdtempSync(path.join(root, 'future-'));
    const fitsPath = path.join(dir, 'frame.fit');
    fs.writeFileSync(fitsPath, fits(false));
    // A telescope whose clock runs an hour fast stamps its files this way.
    const ahead = new Date(Date.now() + 60 * 60 * 1000);
    fs.utimesSync(fitsPath, ahead, ahead);

    await generateFitsThumbnail(fitsPath);
    // The stamp records the frame exactly as it is, so the next request is a cache hit instead of
    // another sharp pass on every tile.
    expect(await fitsThumbnailIsStale(fitsPath)).toBe(false);
  });

  it('redraws for a replacement that kept an older timestamp', async () => {
    const dir = fs.mkdtempSync(path.join(root, 'restored-'));
    const fitsPath = path.join(dir, 'frame.fit');
    fs.writeFileSync(fitsPath, fits(false));
    await generateFitsThumbnail(fitsPath);

    // Restored from a backup, or handed over by a telescope whose clock runs slow: the new copy keeps
    // the old mtime. It is still a new file, and its picture must be redrawn.
    fs.writeFileSync(fitsPath, fits(true));
    const old = new Date(Date.now() - 24 * 60 * 60 * 1000);
    fs.utimesSync(fitsPath, old, old);

    expect(await fitsThumbnailIsStale(fitsPath)).toBe(true);
  });

  it('stamps the file it read, so a replacement landing mid-render is caught on the next request', async () => {
    const dir = fs.mkdtempSync(path.join(root, 'midrender-'));
    const fitsPath = path.join(dir, 'frame.fit');
    fs.writeFileSync(fitsPath, fits(false));

    // The re-download arrives after the frame was read but before the render finished.
    const realReadFile = fs.promises.readFile;
    const spy = vi.spyOn(fs.promises, 'readFile').mockImplementation(async (...args: Parameters<typeof realReadFile>) => {
      const bytes = await realReadFile(...args);
      if (args[0] === fitsPath) fs.writeFileSync(fitsPath, fits(true, 80));
      return bytes;
    });
    try {
      await generateFitsThumbnail(fitsPath);
    } finally {
      spy.mockRestore();
    }

    expect(await fitsThumbnailIsStale(fitsPath)).toBe(true);
  });

  it('leaves a render that is already newer than the FITS alone', async () => {
    const dir = fs.mkdtempSync(path.join(root, 'warm-'));
    const fitsPath = path.join(dir, 'frame.fit');
    fs.writeFileSync(fitsPath, fits(false));
    await generateFitsThumbnail(fitsPath);
    const before = fs.statSync(fitsThumbnailPath(fitsPath)).mtimeMs;

    await generateFitsThumbnail(fitsPath);
    expect(fs.statSync(fitsThumbnailPath(fitsPath)).mtimeMs).toBe(before);
  });
});

/** A full disk or a crash during a render must not leave a broken picture that is then served forever. */
describe('a FITS rendered for print', () => {
  it('has a file of its own, larger than the preview, and goes stale with its source', async () => {
    const dir = fs.mkdtempSync(path.join(root, 'print-'));
    const fitsPath = path.join(dir, 'frame.fit');
    fs.writeFileSync(fitsPath, fits(false, 2400));
    await generateFitsThumbnail(fitsPath, 'preview');
    await generateFitsThumbnail(fitsPath, 'print');
    const side = async (tier: 'preview' | 'print') => (await sharp(fitsThumbnailPath(fitsPath, tier)).metadata()).width;
    expect(await side('print')).toBe(2400);
    expect(await side('preview')).toBeLessThan(2400);
    fs.writeFileSync(fitsPath, fits(true, 2400));
    expect(await fitsThumbnailIsStale(fitsPath, fitsThumbnailPath(fitsPath, 'print'))).toBe(true);
  });
});

describe('a FITS thumbnail that failed to save', () => {
  it('redraws an empty render', async () => {
    const dir = fs.mkdtempSync(path.join(root, 'empty-'));
    const fitsPath = path.join(dir, 'frame.fit');
    fs.writeFileSync(fitsPath, fits(false));
    await generateFitsThumbnail(fitsPath);
    fs.writeFileSync(fitsThumbnailPath(fitsPath), '');

    expect(await fitsThumbnailIsStale(fitsPath)).toBe(true);
    await generateFitsThumbnail(fitsPath);
    expect(fs.statSync(fitsThumbnailPath(fitsPath)).size).toBeGreaterThan(0);
  });

  it('redraws an empty render of a linked file, which is kept elsewhere', async () => {
    const dir = fs.mkdtempSync(path.join(root, 'linked-'));
    const fitsPath = path.join(dir, 'frame.fit');
    const cached = path.join(dir, 'cache', 'frame.jpg');
    fs.writeFileSync(fitsPath, fits(false));
    fs.mkdirSync(path.dirname(cached));
    fs.writeFileSync(cached, '');

    await generateFitsThumbnail(fitsPath, 'thumb', cached);
    expect(fs.statSync(cached).size).toBeGreaterThan(0);
  });

  it('swaps a new render into place instead of writing over the old one', async () => {
    const dir = fs.mkdtempSync(path.join(root, 'swap-'));
    const fitsPath = path.join(dir, 'frame.fit');
    const thumbPath = fitsThumbnailPath(fitsPath);
    fs.writeFileSync(fitsPath, fits(false));
    await generateFitsThumbnail(fitsPath);
    // A second name for the same file on disk: it changes only if the render is rewritten in place,
    // which is when a reader can see half a picture.
    const witness = path.join(dir, 'witness.jpg');
    fs.linkSync(thumbPath, witness);
    const before = fs.readFileSync(witness);

    fs.writeFileSync(fitsPath, fits(true));
    await generateFitsThumbnail(fitsPath);

    expect(fs.readFileSync(thumbPath).equals(before)).toBe(false);
    expect(fs.readFileSync(witness).equals(before)).toBe(true);
    expect(fs.readdirSync(path.dirname(thumbPath)).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });
});

describe('FITS viewer preview', () => {
  it('draws the viewer tier with a darker sky than the plain preview, in a file of its own', async () => {
    const dir = fs.mkdtempSync(path.join(root, 'viewer-'));
    const fitsPath = path.join(dir, 'frame.fit');
    fs.writeFileSync(fitsPath, fits(false));

    await generateFitsThumbnail(fitsPath, 'preview');
    await generateFitsThumbnail(fitsPath, 'viewer');

    const mean = async (tier: 'preview' | 'viewer') =>
      (await sharp(fitsThumbnailPath(fitsPath, tier)).stats()).channels[0].mean;
    expect(fitsThumbnailPath(fitsPath, 'viewer')).not.toBe(fitsThumbnailPath(fitsPath, 'preview'));
    expect(await mean('viewer')).toBeLessThan((await mean('preview')) - 10);
  });
});
