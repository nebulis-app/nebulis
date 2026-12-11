import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { gzipSync, gunzipSync } from 'zlib';
import { mergeSatellites, satelliteFileHandler } from '../../server/lib/stellariumSatellites';
import { compressResponses } from '../../server/lib/compression';
import type { TLERecord } from '../../server/lib/satelliteCatalog';

/** A TLE pair for `id` whose epoch is `epoch` (YYDDD.DDDDDDDD). */
function tle(id: number, epoch: string): [string, string] {
  const n = String(id).padStart(5, '0');
  return [
    `1 ${n}U 98067A   ${epoch}  .00005352  00000-0  10457-3 0  9992`,
    `2 ${n}  51.6327 323.8448 0007212 348.6490  11.4335 15.49180468593565`,
  ];
}

function record(id: number, epoch: string, name = `SAT ${id}`): TLERecord {
  const [line1, line2] = tle(id, epoch);
  return { name, line1, line2, noradId: id };
}

/** One line of Stellarium's file. */
function line(id: number, epoch: string): string {
  return JSON.stringify({
    types: ['Asa'],
    model: 'tle_satellite',
    model_data: { norad_number: id, tle: tle(id, epoch), mag: -1.3, owner: 'Someone' },
    names: [`NAME KEPT ${id}`, `NORAD ${id}`],
  });
}

const parse = (text: string) => text.trim().split('\n').map(l => JSON.parse(l));

describe('mergeSatellites', () => {
  it('takes the newer orbit from the local catalog and keeps the rest of the entry', () => {
    const [merged] = parse(mergeSatellites(`${line(25544, '26308.50000000')}\n`, [record(25544, '26340.50000000')]));
    expect(merged.model_data.tle).toEqual(tle(25544, '26340.50000000'));
    expect(merged.model_data.mag).toBe(-1.3);
    expect(merged.names).toEqual(['NAME KEPT 25544', 'NORAD 25544']);
  });

  it('keeps the shipped orbit when the local one is older', () => {
    const shipped = `${line(25544, '26308.50000000')}\n`;
    expect(mergeSatellites(shipped, [record(25544, '26247.07916240')])).toBe(shipped);
  });

  it('compares epochs across a new year', () => {
    const [merged] = parse(mergeSatellites(`${line(25544, '26360.00000000')}\n`, [record(25544, '27002.00000000')]));
    expect(merged.model_data.tle).toEqual(tle(25544, '27002.00000000'));
  });

  it('adds a recent satellite that only the local catalog has', () => {
    const out = parse(mergeSatellites(`${line(25544, '26308.50000000')}\n`, [record(70000, '26340.00000000', 'NEWSAT')]));
    expect(out).toHaveLength(2);
    expect(out[1]).toEqual({
      types: ['Asa'],
      model: 'tle_satellite',
      model_data: { norad_number: 70000, tle: tle(70000, '26340.00000000') },
      names: ['NAME NEWSAT', 'NORAD 70000'],
    });
  });

  it('does not add a satellite whose only orbit is long out of date', () => {
    const shipped = `${line(25544, '26308.50000000')}\n`;
    expect(mergeSatellites(shipped, [record(70000, '26200.00000000')])).toBe(shipped);
  });

  it('leaves a line it cannot read, and a record that is not a TLE, alone', () => {
    const shipped = `not json\n${line(25544, '26308.50000000')}\n`;
    const broken: TLERecord = { name: 'BROKEN', line1: '1 25544U', line2: '2 25544', noradId: 25544 };
    expect(mergeSatellites(shipped, [broken])).toBe(shipped);
  });
});

describe('the satellite file route', () => {
  let dir: string;
  let file: string;
  const shipped = `${line(25544, '26308.50000000')}\n`;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-sats-'));
    file = path.join(dir, 'tle_satellite.jsonl.gz');
    fs.writeFileSync(file, gzipSync(shipped));
  });
  afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  function app(files: string[], records: () => TLERecord[] | null) {
    const server = express();
    server.use(compressResponses);
    server.get('/sats', satelliteFileHandler({ files, records }));
    server.use((_req, res) => { res.status(299).end(); });
    return server;
  }

  /** The body as sent, without supertest decoding it. */
  const get = (server: express.Express) => request(server).get('/sats').set('Accept-Encoding', 'gzip').buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });

  it('serves the merged file as a gzip file, not as a gzip transfer encoding', async () => {
    const res = await get(app([path.join(dir, 'missing'), file], () => [record(25544, '26340.50000000')]));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/gzip');
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(parse(gunzipSync(res.body as Buffer).toString())[0].model_data.tle).toEqual(tle(25544, '26340.50000000'));
  });

  // Stellarium's engine unpacks the file itself and cannot read a gzip header without a file name: it logs "Cannot
  // uncompress satellite gz file" and asks again every frame. Ordinary gunzip accepts both, so check the bytes.
  it('names the file in the gzip header, as the shipped one does', async () => {
    const body = (await get(app([file], () => [record(25544, '26340.50000000')]))).body as Buffer;
    expect(body[3]).toBe(0x08);
    expect(body.subarray(10, 30).toString('latin1')).toBe('tle_satellite.jsonl\0');
  });

  it('serves the new orbits after the catalog is refreshed', async () => {
    let records = [record(25544, '26340.50000000')];
    const server = app([file], () => records);
    await get(server);
    records = [record(25544, '26341.50000000')];
    const res = await get(server);
    expect(parse(gunzipSync(res.body as Buffer).toString())[0].model_data.tle).toEqual(tle(25544, '26341.50000000'));
  });

  it('passes the request on when there is no local data or no shipped file', async () => {
    expect((await get(app([file], () => null))).status).toBe(299);
    expect((await get(app([path.join(dir, 'missing')], () => [record(25544, '26340.50000000')]))).status).toBe(299);
  });

  it('passes the request on when the shipped file cannot be read', async () => {
    const bad = path.join(dir, 'bad.gz');
    fs.writeFileSync(bad, 'not gzip');
    expect((await get(app([bad], () => [record(25544, '26340.50000000')]))).status).toBe(299);
  });
});
