import { describe, it, expect, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fitsProblem } from '../../server/lib/fitsIntegrity';
import { fitsBytes } from './helpers/fitsBytes';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-fitsintegrity-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

let n = 0;
function file(bytes: Buffer | string): string {
  const p = path.join(root, `${++n}.fit`);
  fs.writeFileSync(p, bytes);
  return p;
}

describe('fitsProblem', () => {
  it('calls a zero-byte file empty', async () => {
    expect(await fitsProblem(file(''))).toBe('empty');
  });

  it('calls a text file named .fit not FITS', async () => {
    expect(await fitsProblem(file('this is a text file.\n'))).toBe('not-fits');
  });

  it('calls a file cut inside the header truncated', async () => {
    expect(await fitsProblem(file(fitsBytes().subarray(0, 200)))).toBe('truncated');
  });

  it('calls a file cut inside the pixels truncated', async () => {
    expect(await fitsProblem(file(fitsBytes(100, 100).subarray(0, 2900)))).toBe('truncated');
  });

  it('accepts a whole file, with or without the final padding', async () => {
    expect(await fitsProblem(file(fitsBytes(100, 100)))).toBeNull();
    expect(await fitsProblem(file(fitsBytes(100, 100, { pad: false })))).toBeNull();
    expect(await fitsProblem(file(fitsBytes(100, 100, { pad: false }).subarray(0, -1)))).toBe('truncated');
  });

  it('accepts a multi-extension file whose first part holds no pixels', async () => {
    const header = ['SIMPLE  =                    T', 'BITPIX  =                    8', 'NAXIS   =                    0', 'END']
      .map(c => c.padEnd(80)).join('').padEnd(2880);
    expect(await fitsProblem(file(Buffer.from(header)))).toBeNull();
  });

  it('lets through what it cannot judge: gzip, an odd header, a file it cannot read', async () => {
    expect(await fitsProblem(file(Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0])))).toBeNull();
    const odd = ['SIMPLE  =                    T', 'BITPIX  =                   12', 'END'].map(c => c.padEnd(80)).join('').padEnd(2880);
    expect(await fitsProblem(file(Buffer.from(odd)))).toBeNull();
    expect(await fitsProblem(path.join(root, 'missing.fit'))).toBeNull();
  });
});
