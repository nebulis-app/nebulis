/**
 * What the app has downloaded or derived, how much disk each source takes, and clearing the ones that rebuild themselves.
 *
 * A source is a fixed set of folders under DATA_DIR, never a path the caller names, so a request can only pick from this
 * list. Sizes walk the folders without following links. Clearing removes what is inside the folders and leaves the
 * folders. Only data that is fetched or built again when needed is listed. Catalog pack pictures, satellite data and
 * plate-solver data are left out on purpose: they are not caches (a pack's pictures are installed once, so deleting some
 * leaves a pack that says it is installed), and a Clear button for them would be a trap.
 */
import fs from 'fs';
import path from 'path';
import { DATA_DIR, THUMBNAILS_DIR } from './paths.js';
import { cacheLimitFromEnv } from './stellariumCdn.js';

export const DOWNLOADED_SOURCE_IDS = ['skyTiles', 'surveyTiles', 'resizedPictures', 'thumbnails'] as const;
export type DownloadedSourceId = typeof DOWNLOADED_SOURCE_IDS[number];

export interface DownloadedSourceUsage {
  id: DownloadedSourceId;
  bytes: number;
  files: number;
  /** Newest file's modified time, ms since the epoch; null when the source is empty. */
  newestMs: number | null;
  /** The size the source trims itself to, when it has one. */
  limitBytes: number | null;
}

interface SourceDef {
  id: DownloadedSourceId;
  /** Folders measured, and emptied by a clear. */
  dirs: string[];
  limitBytes?: () => number;
}

const SKY_CACHE = path.join(DATA_DIR, 'sky-cache');

function definitions(): SourceDef[] {
  return [
    { id: 'skyTiles', dirs: [path.join(DATA_DIR, 'stellarium-cdn')], limitBytes: () => cacheLimitFromEnv(process.env.STELLARIUM_CACHE_MB) },
    { id: 'surveyTiles', dirs: [path.join(SKY_CACHE, 'hips-tiles'), path.join(SKY_CACHE, 'cutouts')] },
    { id: 'resizedPictures', dirs: [path.join(SKY_CACHE, 'resized')] },
    { id: 'thumbnails', dirs: [THUMBNAILS_DIR] },
  ];
}

interface Walked { bytes: number; files: number; newestMs: number | null }

async function walk(dir: string, into: Walked): Promise<void> {
  let entries: fs.Dirent[];
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { await walk(full, into); continue; }
    if (!e.isFile()) continue; // links and devices are not counted and never followed
    try {
      const st = await fs.promises.stat(full);
      into.bytes += st.size;
      into.files += 1;
      if (into.newestMs === null || st.mtimeMs > into.newestMs) into.newestMs = st.mtimeMs;
    } catch { /* removed while walking */ }
  }
}

async function measure(def: SourceDef): Promise<Walked> {
  const out: Walked = { bytes: 0, files: 0, newestMs: null };
  for (const dir of def.dirs) await walk(dir, out);
  return out;
}

export async function getDownloadedDataUsage(): Promise<DownloadedSourceUsage[]> {
  const result: DownloadedSourceUsage[] = [];
  for (const def of definitions()) {
    const w = await measure(def);
    result.push({ id: def.id, ...w, limitBytes: def.limitBytes ? def.limitBytes() : null });
  }
  return result;
}

export function isDownloadedSourceId(value: string): value is DownloadedSourceId {
  return (DOWNLOADED_SOURCE_IDS as readonly string[]).includes(value);
}

/** Empty a source. Returns what was removed. Entries are removed by name from the fixed folder, links as links. */
export async function clearDownloadedData(id: DownloadedSourceId): Promise<{ freedBytes: number; files: number }> {
  const def = definitions().find(d => d.id === id);
  if (!def) throw new Error(`unknown source ${id}`);
  const before = await measure(def);
  // A clear that removed every entry leaves nothing behind, so the second walk is only needed when something stayed
  // (a file in use, a permission problem). On a large thumbnail cache that walk is the expensive half of the call.
  let somethingStayed = false;
  for (const dir of def.dirs) {
    let entries: fs.Dirent[];
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      try { await fs.promises.rm(path.join(dir, e.name), { recursive: true, force: true }); } catch { somethingStayed = true; }
    }
  }
  const after = somethingStayed ? await measure(def) : { bytes: 0, files: 0 };
  return { freedBytes: Math.max(0, before.bytes - after.bytes), files: Math.max(0, before.files - after.files) };
}
