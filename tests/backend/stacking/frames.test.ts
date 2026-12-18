import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FrameReader, ReaderCache } from '../../../server/lib/stacking/frameReader.js';
import { createFloatFits, openFloatFits, writeCards } from '../../../server/lib/stacking/fitsWriter.js';
import { readFloatFits, writeFits, writeFits16 } from './syntheticSky.js';

let dir: string;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-frames-')); });
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const W = 12, H = 9;
const ramp = Array.from({ length: W * H }, (_, i) => i + 5);

describe('reading frames', () => {
  it.each([8, 16, 32, -32, -64])('reads a rectangle of a BITPIX %i frame', bitpix => {
    const file = path.join(dir, `b${bitpix}.fit`);
    writeFits(file, W, H, bitpix, ramp, bitpix === 16 ? { BZERO: 32768 } : {});
    const frame = FrameReader.open(file);
    const out = new Float32Array(4 * 3);
    frame.read({ x: 5, y: 2, width: 4, height: 3 }, out);
    frame.close();
    expect([...out]).toEqual([2, 3, 4].flatMap(y => [5, 6, 7, 8].map(x => y * W + x + 5)));
  });

  it('refuses a truncated file', () => {
    const file = path.join(dir, 'short.fit');
    writeFits16(file, 200, 200, new Uint16Array(40000));
    fs.truncateSync(file, 2880 + 5000);
    expect(() => FrameReader.open(file)).toThrow(expect.objectContaining({ code: 'invalidFits' }));
  });

  it('refuses a header that never ends', () => {
    const file = path.join(dir, 'noend.fit');
    fs.writeFileSync(file, 'SIMPLE  =                    T'.padEnd(2880));
    expect(() => FrameReader.open(file)).toThrow(expect.objectContaining({ code: 'invalidFits' }));
  });

  it('refuses an already debayered three-plane frame', () => {
    const file = path.join(dir, 'rgb.fit');
    writeFits(file, W, H, 16, [...ramp, ...ramp, ...ramp], {}, 3);
    expect(() => FrameReader.open(file)).toThrow(expect.objectContaining({ code: 'unsupported' }));
  });

  it('says a missing file is gone', () => {
    expect(() => FrameReader.open(path.join(dir, 'nope.fit'))).toThrow(expect.objectContaining({ code: 'frameGone' }));
  });

  it('reads the color pattern, exposure and row order as written', () => {
    const file = path.join(dir, 'grbg.fit');
    writeFits16(file, W, H, ramp, { BAYERPAT: 'GRBG', EXPTIME: 30, ROWORDER: 'BOTTOM-UP', OBJECT: 'M42' });
    const frame = FrameReader.open(file);
    expect(frame.info).toMatchObject({ bayer: 'GRBG', channels: 3, exposureSec: 30, rowOrder: 'BOTTOM-UP', object: 'M42', width: W, height: H });
    frame.close();
  });

  it('never holds more than the limit open', () => {
    const files = Array.from({ length: 40 }, (_, i) => path.join(dir, `many${i}.fit`));
    for (const f of files) writeFits16(f, W, H, ramp);
    let open = 0, most = 0;
    const realOpen = fs.openSync, realClose = fs.closeSync;
    const o = vi.spyOn(fs, 'openSync').mockImplementation((...a) => { const fd = realOpen(...a); most = Math.max(most, ++open); return fd; });
    const c = vi.spyOn(fs, 'closeSync').mockImplementation(fd => { open--; realClose(fd); });
    const cache = new ReaderCache(8);
    const out = new Float32Array(1);
    for (const f of [...files, ...files]) cache.get(f).read({ x: 0, y: 0, width: 1, height: 1 }, out);
    cache.closeAll();
    o.mockRestore(); c.mockRestore();
    expect(most).toBe(8);
    expect(open).toBe(0);
  });
});

describe('writing the result', () => {
  it('writes rectangles that read back exactly', () => {
    const file = path.join(dir, 'out.fit');
    createFloatFits(file, { width: 10, height: 6, planes: 3 }, [['STACKCNT', 12]]);
    const out = openFloatFits(file);
    const value = (p: number, x: number, y: number) => p * 1000 + y * 10 + x + 0.25;
    for (let p = 0; p < 3; p++) {
      for (const rect of [{ x: 0, y: 0, width: 7, height: 4 }, { x: 7, y: 0, width: 3, height: 4 }, { x: 0, y: 4, width: 7, height: 2 }, { x: 7, y: 4, width: 3, height: 2 }]) {
        const data = new Float32Array(rect.width * rect.height);
        for (let y = 0; y < rect.height; y++) for (let x = 0; x < rect.width; x++) data[y * rect.width + x] = value(p, rect.x + x, rect.y + y);
        out.writeRect(p, rect, data);
      }
    }
    out.close();
    const back = readFloatFits(file);
    expect(back.header.STACKCNT).toBe('12');
    back.planes.forEach((plane, p) => plane.forEach((v, i) => expect(v).toBe(Math.fround(value(p, i % 10, Math.floor(i / 10))))));
    expect(fs.statSync(file).size % 2880).toBe(0);
  });

  it('keeps every header card 80 bytes with an accented name', () => {
    const file = path.join(dir, 'accent.fit');
    createFloatFits(file, { width: 4, height: 4, planes: 1 }, [['OBJECT', "Nébuleuse d'Orion"], ['HISTORY', 'x'.repeat(200)]]);
    const back = readFloatFits(file);
    expect(back.header.OBJECT).toBe("'N?buleuse d''Orion'");
    expect(back.dataOffset % 2880).toBe(0);
    expect(fs.statSync(file).size).toBe(back.dataOffset + 2880);
  });

  it('fills spare cards without moving the data', () => {
    const file = path.join(dir, 'spare.fit');
    createFloatFits(file, { width: 2, height: 2, planes: 1 }, []);
    const out = openFloatFits(file);
    out.writeRect(0, { x: 0, y: 0, width: 2, height: 2 }, Float32Array.of(1, 2, 3, 4));
    out.close();
    const before = readFloatFits(file);
    writeCards(file, [['CRVAL1', 83.8221], ['CTYPE1', 'RA---TAN']]);
    const after = readFloatFits(file);
    expect(Number(after.header.CRVAL1)).toBeCloseTo(83.8221, 6);
    expect(after.header.CTYPE1).toBe("'RA---TAN'");
    expect(after.dataOffset).toBe(before.dataOffset);
    expect([...after.planes[0]]).toEqual([1, 2, 3, 4]);
  });
});
