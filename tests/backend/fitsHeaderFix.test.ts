/**
 * nebulis-app/nebulis#153: a FITS copy handed out for stacking carries FILTER and IMAGETYP under Nebulis's names,
 * at the original's exact size, and the library's own file is never touched.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-fits-fix-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { fixFitsHeader, isPlainFits } from '../../server/lib/fitsHeaderFix';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter, FileFixQuerySchema } from '../../server/routes/library';
import { LIBRARY_DIR } from '../../server/lib/paths';

/** A FITS file: these cards, END, a padded header, then `data`. */
function fits(cards: string[], data = Buffer.alloc(2880, 9)): Buffer {
  const all = ['SIMPLE  =                    T', 'BITPIX  =                   16', 'NAXIS   =                    0', ...cards];
  let text = all.map(c => c.padEnd(80)).join('') + 'END'.padEnd(80);
  text = text.padEnd(Math.ceil(text.length / 2880) * 2880);
  return Buffer.concat([Buffer.from(text, 'latin1'), data]);
}

const cardsOf = (buf: Buffer) => {
  const text = buf.subarray(0, 2880 * 4).toString('latin1');
  const out: string[] = [];
  for (let at = 0; at < text.length; at += 80) {
    const c = text.slice(at, at + 80);
    if (c.startsWith('END')) break;
    out.push(c.trimEnd());
  }
  return out;
};
const card = (buf: Buffer, key: string) => cardsOf(buf).find(c => c.slice(0, 8).trimEnd() === key) ?? null;

describe('fixFitsHeader', () => {
  it("renames an old firmware's filter in place, keeping the header's size", () => {
    const file = fits(["FILTER  = 'Duo-Band'           / Filter", "TELESCOP= 'DWARFIII'"]);
    const header = fixFitsHeader(file, { frameType: 'light', filter: 'HO' })!;
    expect(header.length).toBe(2880);
    const fixed = Buffer.concat([header, file.subarray(header.length)]);
    expect(fixed.length).toBe(file.length);
    expect(card(fixed, 'FILTER')).toMatch(/^FILTER {2}= 'HO {6}'/);
    expect(card(fixed, 'IMAGETYP')).toMatch(/^IMAGETYP= 'Light Frame'/);
    // The data after the header is the original's.
    expect(fixed.subarray(2880).equals(file.subarray(2880))).toBe(true);
  });

  it("adds FILTER and IMAGETYP to a DWARF CALI_FRAME flat, which has neither", () => {
    const flat = fits(['EXTEND  =                    T', 'BZERO   =                32768', 'BSCALE  =                    1', "BAYERPAT= 'RGGB'"]);
    const header = fixFitsHeader(flat, { frameType: 'flat', filter: 'HO' })!;
    expect(header.length).toBe(2880);
    expect(card(header, 'FILTER')).toMatch(/'HO {6}'/);
    expect(card(header, 'IMAGETYP')).toMatch(/'Flat Field'/);
  });

  it('changes nothing when the names already agree, and keeps an IMAGETYP already there', () => {
    expect(fixFitsHeader(fits(["FILTER  = 'HO'", "IMAGETYP= 'LIGHT'"]), { frameType: 'light', filter: 'HO' })).toBeNull();
    // A dark keeps its FILTER: only lights and flats are renamed.
    expect(fixFitsHeader(fits(["FILTER  = 'Dark'", "IMAGETYP= 'DARK'"]), { frameType: 'dark', filter: 'HO' })).toBeNull();
    expect(fixFitsHeader(fits([]), {})).toBeNull();
  });

  it('adds nothing when the header block is full, and renames in place still', () => {
    const many = Array.from({ length: 32 }, (_, i) => `COMMENT ${i}`); // 3 + 32 + END = 36 cards: a full block
    expect(fixFitsHeader(fits(many), { frameType: 'light', filter: 'HO' })).toBeNull();
    const withFilter = fits(["FILTER  = 'Duo-Band'", ...many.slice(1)]);
    const header = fixFitsHeader(withFilter, { frameType: 'light', filter: 'HO' })!;
    expect(header.length).toBe(2880);
    expect(card(header, 'FILTER')).toMatch(/'HO {6}'/);
    expect(card(header, 'IMAGETYP')).toBeNull();
  });

  it('turns a CHECKSUM that no longer holds into a COMMENT, and writes a quote right', () => {
    const header = fixFitsHeader(fits(["CHECKSUM= 'abc'", "DATASUM = '123'"]), { frameType: 'light', filter: "Baader O'III" })!;
    expect(card(header, 'CHECKSUM')).toBeNull();
    expect(card(header, 'DATASUM')).not.toBeNull();
    expect(card(header, 'FILTER')).toMatch(/^FILTER {2}= 'Baader O''III'/);
  });

  it('leaves what is not a plain FITS file alone', () => {
    expect(fixFitsHeader(Buffer.from('not a fits file'.padEnd(2880)), { frameType: 'light', filter: 'HO' })).toBeNull();
    expect(isPlainFits('a.fits')).toBe(true);
    expect(isPlainFits('a.FIT')).toBe(true);
    expect(isPlainFits('a.fits.fz')).toBe(false);
    expect(isPlainFits('a.xisf')).toBe(false);
  });
});

describe('GET /library/file with frameType and filter', () => {
  let server: http.Server;
  let base: string;
  const original = fits(["FILTER  = 'Duo-Band'", "TELESCOP= 'DWARFIII'"], Buffer.alloc(5000, 3));
  const abs = path.join(LIBRARY_DIR, 'NGC1499', 'light.fits');

  beforeAll(async () => {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, original);
    const app = express();
    app.use(apiEnvelope);
    app.use((req, _res, next) => { req.userRole = 'viewer'; next(); });
    app.use('/library', libraryRouter);
    server = http.createServer(app);
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>(r => server.close(() => r()));
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  });

  const url = (extra: string) => `${base}/library/file?path=${encodeURIComponent('NGC1499/light.fits')}${extra}`;

  it('serves the file as it is without them', async () => {
    const body = Buffer.from(await (await fetch(url(''))).arrayBuffer());
    expect(body.equals(original)).toBe(true);
  });

  it("serves a copy with the plan's filter, at the same size, and never touches the library's file", async () => {
    const res = await fetch(url('&frameType=light&filter=HO'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe(String(original.length));
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.length).toBe(original.length);
    expect(card(body, 'FILTER')).toMatch(/'HO {6}'/);
    expect(card(body, 'IMAGETYP')).toMatch(/'Light Frame'/);
    expect(body.subarray(2880).equals(original.subarray(2880))).toBe(true);
    expect(fs.readFileSync(abs).equals(original)).toBe(true);
  });

  it('resumes from any byte, inside the header or past it, as the full copy would read', async () => {
    const full = Buffer.from(await (await fetch(url('&frameType=light&filter=HO'))).arrayBuffer());
    for (const from of [0, 100, 2879, 2880, 4000]) {
      const res = await fetch(url('&frameType=light&filter=HO'), { headers: { Range: `bytes=${from}-` } });
      expect(res.status).toBe(206);
      expect(res.headers.get('content-range')).toBe(`bytes ${from}-${full.length - 1}/${full.length}`);
      expect(Buffer.from(await res.arrayBuffer()).equals(full.subarray(from))).toBe(true);
    }
    const part = await fetch(url('&frameType=light&filter=HO'), { headers: { Range: 'bytes=2870-2889' } });
    expect(Buffer.from(await part.arrayBuffer()).equals(full.subarray(2870, 2890))).toBe(true);
    expect((await fetch(url('&frameType=light&filter=HO'), { headers: { Range: `bytes=${full.length}-` } })).status).toBe(416);
  });

  it('accepts the query fields missing, null-ish or set, and refuses an unknown frame type', () => {
    expect(FileFixQuerySchema.safeParse({}).success).toBe(true);
    expect(FileFixQuerySchema.safeParse({ frameType: null, filter: null }).success).toBe(true);
    expect(FileFixQuerySchema.safeParse({ frameType: 'flat', filter: 'HO' }).data).toEqual({ frameType: 'flat', filter: 'HO' });
    expect(FileFixQuerySchema.safeParse({ frameType: 'stack' }).success).toBe(false);
  });
});
