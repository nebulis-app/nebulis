/**
 * The satellites file of the sky map, with current orbits.
 *
 * The Stellarium copy ships `tle_satellite.jsonl.gz` as it stood when the copy was taken, and a low orbit is wrong within days.
 * The server already keeps a CelesTrak catalog (satelliteCatalog.ts), so it serves the shipped file with each satellite's newer
 * orbit swapped in. The shipped entry keeps its names and brightness; CelesTrak only has the orbit.
 */
import fs from 'fs';
import { promisify } from 'util';
import { gzip, gunzip } from 'zlib';
import type { RequestHandler } from 'express';
import { log } from './logger.js';
import { isRecord } from './typeGuards.js';
import type { TLERecord } from './satelliteCatalog.js';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

const DAY_MS = 24 * 60 * 60 * 1000;
/** The name stored in the gzip header. */
const GZIP_NAME = Buffer.from('tle_satellite.jsonl\0', 'latin1');
/** A satellite the shipped file lacks is added only if its orbit is no older than this, counted from the file's newest. */
const ADDED_MAX_LAG_MS = 30 * DAY_MS;

/** When a TLE's elements were measured, from line 1 (`YYDDD.DDDDDDDD`, UTC). Null when the line is not a full TLE line. */
function epochMs(line1: unknown): number | null {
  if (typeof line1 !== 'string' || line1.length < 69 || !line1.startsWith('1 ')) return null;
  const yy = Number(line1.slice(18, 20));
  const day = Number(line1.slice(20, 32));
  if (!Number.isInteger(yy) || !Number.isFinite(day) || day < 1) return null;
  // The format has two year digits; Sputnik was 1957.
  return Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (day - 1) * DAY_MS;
}

interface Orbit { name: string; tle: [string, string]; epoch: number }

function orbitsById(records: readonly TLERecord[]): Map<number, Orbit> {
  const orbits = new Map<number, Orbit>();
  for (const r of records) {
    const epoch = epochMs(r.line1.trimEnd());
    if (epoch === null || r.line2.trimEnd().length < 69) continue;
    orbits.set(r.noradId, { name: r.name.trim(), tle: [r.line1.trimEnd(), r.line2.trimEnd()], epoch });
  }
  return orbits;
}

/** `shipped` (one JSON object per line) with the newer orbits from `records`, and the recent satellites it does not have. */
export function mergeSatellites(shipped: string, records: readonly TLERecord[]): string {
  const orbits = orbitsById(records);
  const present = new Set<number>();
  let newest = 0;

  const lines = shipped.split('\n').filter(l => l !== '').map(text => {
    let entry: unknown;
    try { entry = JSON.parse(text); } catch { return text; }
    if (!isRecord(entry) || !isRecord(entry.model_data)) return text;
    const { norad_number: id, tle } = entry.model_data;
    if (typeof id !== 'number') return text;
    present.add(id);
    const epoch = Array.isArray(tle) ? epochMs(tle[0]) : null;
    if (epoch !== null) newest = Math.max(newest, epoch);
    const orbit = orbits.get(id);
    if (!orbit || (epoch !== null && orbit.epoch <= epoch)) return text;
    return JSON.stringify({ ...entry, model_data: { ...entry.model_data, tle: orbit.tle } });
  });

  for (const [id, orbit] of orbits) {
    if (present.has(id) || orbit.epoch < newest - ADDED_MAX_LAG_MS) continue;
    lines.push(JSON.stringify({
      types: ['Asa'],
      model: 'tle_satellite',
      model_data: { norad_number: id, tle: orbit.tle },
      names: [`NAME ${orbit.name}`, `NORAD ${id}`],
    }));
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Gzip with a file name in the header. Node writes none, and Stellarium's engine, which unpacks the file itself, cannot read
 * it without one: it fails and asks for the file again every frame.
 */
async function gzipNamed(text: string): Promise<Buffer> {
  const packed = await gzipAsync(text);
  packed[3] |= 0x08; // FNAME: the name follows the 10 byte header
  return Buffer.concat([packed.subarray(0, 10), GZIP_NAME, packed.subarray(10)]);
}

export interface SatelliteFileOptions {
  /** Where the shipped file may be; the first that exists is used. */
  files: readonly string[];
  /** The local catalog, or null when there is nothing newer than the shipped file to offer. */
  records: () => readonly TLERecord[] | null;
}

/**
 * Serves the merged file. The work is done once per catalog download: the route needs no login, so a request must stay cheap.
 * Anything that goes wrong passes the request on, and the shipped file is served as before.
 */
export function satelliteFileHandler({ files, records }: SatelliteFileOptions): RequestHandler {
  let built: { from: readonly TLERecord[]; body: Promise<Buffer> } | null = null;

  const build = async (file: string, from: readonly TLERecord[]) => {
    const shipped = (await gunzipAsync(await fs.promises.readFile(file))).toString('utf8');
    return gzipNamed(mergeSatellites(shipped, from));
  };

  return (_req, res, next) => {
    const from = records();
    const file = files.find(f => fs.existsSync(f));
    if (!from || from.length === 0 || !file) { next(); return; }
    if (built?.from !== from) built = { from, body: build(file, from) };
    const current = built;
    current.body.then(body => {
      // `application/gzip`, not a Content-Encoding: the engine unpacks the file itself.
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(body);
    }).catch((err: unknown) => {
      if (built === current) built = null;
      log.warn({ err }, '[sky] Could not add current orbits to the satellites file');
      next();
    });
  };
}
