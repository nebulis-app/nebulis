import { describe, it, expect, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { generateFitsThumbnail, fitsThumbnailPath } from '../../server/lib/fitsThumbnail';
import { parseFits } from '../../src/lib/fits';

// Only the card whose keyword is exactly END closes a header. The viewer and the thumbnail decoder once
// stopped at any keyword starting with those letters (ENDTIME), losing every card after it: a color
// frame drew gray, and 16-bit values were read without their BZERO.

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-fitsend-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const SIZE = 64;

/** A Bayer mosaic with a red-heavy pattern, with `early` ahead of the BZERO and BAYERPAT cards. */
function bayerFits(early: string): Buffer {
  const cards = [
    'SIMPLE  =                    T',
    'BITPIX  =                   16',
    'NAXIS   =                    2',
    `NAXIS1  = ${String(SIZE).padStart(20)}`,
    `NAXIS2  = ${String(SIZE).padStart(20)}`,
    early,
    'BZERO   =                32768',
    "BAYERPAT= 'RGGB    '",
    'END',
  ].map(c => c.padEnd(80));
  const header = Buffer.from(cards.join('').padEnd(2880), 'ascii');
  const data = Buffer.alloc(2880 * Math.ceil((SIZE * SIZE * 2) / 2880));
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const red = y % 2 === 0 && x % 2 === 0;
      const value = (red ? 30000 : 4000) + ((x * 37 + y * 11) % 2000);
      data.writeInt16BE(value - 32768, 2 * (y * SIZE + x));
    }
  }
  return Buffer.concat([header, data]);
}

const WITH_END_KEYWORD = 'ENDTIME =                    5';
const WITHOUT = 'COMMENT nothing to see here';

async function thumbnailOf(name: string, buf: Buffer): Promise<Buffer> {
  const file = path.join(root, name);
  fs.writeFileSync(file, buf);
  await generateFitsThumbnail(file);
  return fs.readFileSync(fitsThumbnailPath(file));
}

describe('a FITS keyword that starts with END', () => {
  it('does not close the header in the web viewer', () => {
    const buf = bayerFits(WITH_END_KEYWORD);
    const parsed = parseFits(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) as ArrayBuffer);
    expect(parsed.header.BZERO).toBe(32768);
    expect(parsed.bayerPattern).toBe('RGGB');
  });

  it('does not close the header in the thumbnail renderer', async () => {
    const expected = await thumbnailOf('plain.fit', bayerFits(WITHOUT));
    const actual = await thumbnailOf('endtime.fit', bayerFits(WITH_END_KEYWORD));
    expect(actual.equals(expected)).toBe(true);
  });
});
