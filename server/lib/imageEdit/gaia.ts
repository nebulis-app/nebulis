/**
 * Star colors from the Gaia catalog, for matching a picture's stars to what they really are (colorMatch.ts).
 *
 * This is the one place picture processing asks the internet for anything: the sky position and size of the field go to ESA's
 * public Gaia archive (a cone search), nothing about the owner, the computer or the file. The answer is kept on disk by field, so
 * a field is asked about once. The owner can turn it off in Settings (`starColorLookup`).
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DATA_DIR } from '../paths.js';
import db from '../db.js';
import { log } from '../logger.js';
import type { GaiaStar } from './colorCatalog.js';

const ARCHIVE = 'https://gea.esac.esa.int/tap-server/tap/sync';
const CACHE_DIR = path.join(DATA_DIR, 'gaia-cache');
const MAX_STARS = 4000;
const TIMEOUT_MS = 60_000;
/** Bright enough to measure well in a stack, faint enough that a field has plenty. A wider window times out in the Milky Way. */
const FAINTEST = 14, BRIGHTEST = 9;

const stmts = {
  get: db.prepare<[string], { value: string }>('SELECT value FROM imageEditSettings WHERE key = ?'),
  set: db.prepare('INSERT INTO imageEditSettings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
};

/** Whether the owner lets Nebulis look up star colors online. On unless switched off. */
export function starColorLookupEnabled(): boolean {
  return stmts.get.get('starColorLookup')?.value !== '0';
}

export function setStarColorLookup(enabled: boolean): void {
  stmts.set.run('starColorLookup', enabled ? '1' : '0');
}

export class GaiaLookupError extends Error {
  constructor(message: string, readonly reason: 'offline' | 'empty') {
    super(message);
    this.name = 'GaiaLookupError';
  }
}

/** The query for a cone: the same field always writes the same text, so it can be cached by it. */
export function coneQuery(raDeg: number, decDeg: number, radiusDeg: number): string {
  return `SELECT TOP ${MAX_STARS} ra, dec, phot_g_mean_mag, bp_rp FROM gaiadr3.gaia_source `
    + `WHERE 1=CONTAINS(POINT('ICRS',ra,dec),CIRCLE('ICRS',${raDeg},${decDeg},${radiusDeg})) `
    + `AND phot_g_mean_mag BETWEEN ${BRIGHTEST} AND ${FAINTEST} AND bp_rp IS NOT NULL ORDER BY phot_g_mean_mag`;
}

export function parseGaiaCsv(text: string): GaiaStar[] {
  const stars: GaiaStar[] = [];
  for (const line of text.split('\n').slice(1)) {
    const [ra, dec, g, bpRp] = line.split(',').map(v => (v.trim() === '' ? NaN : Number(v)));
    if ([ra, dec, g, bpRp].every(Number.isFinite)) stars.push({ ra, dec, g, bpRp });
  }
  return stars;
}

/** Stars with a known color inside a cone. The field is rounded outward so nearby fields share an answer. */
export async function gaiaStars(raDeg: number, decDeg: number, radiusDeg: number, fetchText: (query: string, signal: AbortSignal) => Promise<string> = askArchive): Promise<GaiaStar[]> {
  const ra = Math.round(raDeg * 20) / 20, dec = Math.round(decDeg * 20) / 20;
  const radius = Math.min(3, Math.ceil((radiusDeg + 0.05) * 10) / 10);
  const query = coneQuery(ra, dec, radius);
  const file = path.join(CACHE_DIR, `${crypto.createHash('sha256').update(query).digest('hex').slice(0, 24)}.json`);
  try {
    const kept = JSON.parse(await fs.promises.readFile(file, 'utf8')) as GaiaStar[];
    if (Array.isArray(kept) && kept.length) return kept;
  } catch { /* not asked yet */ }
  let text = '';
  // A busy archive sometimes gives up on the first ask and answers the second.
  for (let attempt = 1; attempt <= 2 && !text; attempt++) {
    try {
      text = await fetchText(query, AbortSignal.timeout(TIMEOUT_MS));
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err), attempt }, '[image edit] Gaia lookup failed');
      if (attempt === 2) throw new GaiaLookupError('The star catalog could not be reached', 'offline');
    }
  }
  const stars = parseGaiaCsv(text);
  if (!stars.length) throw new GaiaLookupError('The star catalog has no stars for this field', 'empty');
  await fs.promises.mkdir(CACHE_DIR, { recursive: true });
  await fs.promises.writeFile(file, JSON.stringify(stars));
  return stars;
}

async function askArchive(query: string, signal: AbortSignal): Promise<string> {
  const body = new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'csv', QUERY: query });
  const response = await fetch(ARCHIVE, { method: 'POST', body, signal, headers: { 'User-Agent': 'Nebulis' } });
  if (!response.ok) throw new Error(`The archive answered ${response.status}`);
  return response.text();
}
