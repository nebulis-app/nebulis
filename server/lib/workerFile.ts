/**
 * Finds the file a worker thread starts from.
 *
 * It is in one of three places. Next to the code that starts it as `<name>.ts` when the server runs from source, or `.js` when
 * it is compiled (Docker). Beside the bundle as `<name>.cjs` (its own tsup entry) when the bundle runs from a real folder. And
 * inside a `pkg` executable, where a worker cannot load a file from the snapshot: the build stages it as the asset
 * `assets/<asset>/<name>.worker`, and it is written to the data folder once and started from there.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const SNAPSHOT_MARK = /[\\/]snapshot[\\/]/;

/** A packaged executable keeps its files in a read-only snapshot that a worker thread cannot load from. */
function extractFromSnapshot(here: string, dataDir: string, name: string, asset: string): string | null {
  const inside = path.join('assets', asset, `${name}.worker`);
  const staged = [path.join(here, inside), path.join(here, '..', inside)].find(p => fs.existsSync(p));
  if (!staged) return null;
  const code = fs.readFileSync(staged);
  const hash = crypto.createHash('sha1').update(code).digest('hex').slice(0, 12);
  const dir = path.join(dataDir, 'cache');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${asset}-${hash}.cjs`);
  if (!fs.existsSync(target)) fs.writeFileSync(target, code);
  return target;
}

/** Where the worker `name` is for code running from `here`, or null when there is none. */
export function resolveWorkerFile(here: string, dataDir: string, name: string, asset: string): string | null {
  if (SNAPSHOT_MARK.test(here)) return extractFromSnapshot(here, dataDir, name, asset);
  return ['.cjs', '.js', '.ts'].map(ext => path.join(here, name + ext)).find(p => fs.existsSync(p)) ?? null;
}
