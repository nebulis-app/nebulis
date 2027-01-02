import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { collectObjectSources } from '../../server/lib/library/folderScan';

/** A FITS header block with an OBJECT card, and no pixels. */
function fitsNaming(object: string): Buffer {
  const cards = ['SIMPLE  =                    T', `OBJECT  = '${object}'`, 'END'];
  return Buffer.from(cards.map(c => c.padEnd(80)).join('').padEnd(2880), 'ascii');
}

describe('loose files beside one named target', () => {
  let root: string;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'mixed-root-'));
    fs.writeFileSync(path.join(root, '2026-05-02-203015-Lunar.jpg'), 'x');
    fs.writeFileSync(path.join(root, 'Untitled-1.fits'), fitsNaming('M101'));
    fs.writeFileSync(path.join(root, 'M101_final_edit.jpg'), 'x');
    fs.writeFileSync(path.join(root, 'stacked.jpg'), 'x');
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('files one that names another object under that object', () => {
    const files = Object.fromEntries(collectObjectSources(root).sources.map(s => [s.folderName, [...(s.fileNames ?? [])].sort()]));
    expect(files).toEqual({
      Lunar: ['2026-05-02-203015-Lunar.jpg', 'stacked.jpg'],
      M101: ['M101_final_edit.jpg', 'Untitled-1.fits'],
    });
  });
});
