import fs from 'node:fs';
import path from 'node:path';

/**
 * The cache behind `/stellarium/cdn/<host>/<tail>`. The route is outside `/api` and has no login (the sky page is a
 * sandboxed frame and sends no cookies), so anyone who can reach the server can ask it to fetch from Stellarium's CDN.
 * Three limits keep that from being used to fill the disk or to hammer the CDN:
 *   - a tile order past what Stellarium's surveys have is refused before anything is fetched;
 *   - the cache has a size cap and drops the least recently written files when it is over;
 *   - identical requests that arrive together share one fetch, at most a few fetches run at once, and an answer
 *     the CDN refused (403/404) is remembered for a while instead of asked again.
 */

/** Deepest HiPS order any Stellarium survey has (DSS and Gaia stop at 9). */
export const MAX_TILE_ORDER = 9;
/** Largest single file kept. The biggest real file is the asteroid list, about 5 MB. */
export const MAX_FILE_BYTES = 32 * 1024 * 1024;
export const DEFAULT_CACHE_BYTES = 512 * 1024 * 1024;
export const MAX_CONCURRENT_FETCHES = 6;
export const REFUSED_MEMORY_MS = 10 * 60 * 1000;
/** The refusals kept at once. The key is a request path, so without a cap a flood of made-up paths would grow the map without end. */
export const MAX_REFUSED_ENTRIES = 2000;

/** Null when the path asks for a tile order that does not exist. */
export function tileOrderOf(rel: string): number | null {
  const m = rel.match(/(?:^|\/)Norder(\d+)(?:\/|$)/);
  return m ? Number(m[1]) : null;
}

export function isPlausibleTilePath(rel: string): boolean {
  const order = tileOrderOf(rel);
  return order === null || order <= MAX_TILE_ORDER;
}

export type CdnAnswer =
  | { kind: 'body'; status: 200; body: Buffer; contentType: string }
  | { kind: 'status'; status: number };

export interface CdnCacheOptions {
  dir: string;
  maxBytes?: number;
  fetchImpl?: (url: string) => Promise<Response>;
  now?: () => number;
}

export class StellariumCdnCache {
  private readonly dir: string;
  private readonly maxBytes: number;
  private readonly fetchImpl: (url: string) => Promise<Response>;
  private readonly now: () => number;
  private readonly inflight = new Map<string, Promise<CdnAnswer>>();
  private readonly refused = new Map<string, { status: number; until: number }>();
  private waiting: Array<() => void> = [];
  private running = 0;
  private bytes: number | null = null;
  private trimming = false;

  constructor(opts: CdnCacheOptions) {
    this.dir = opts.dir;
    this.maxBytes = opts.maxBytes ?? DEFAULT_CACHE_BYTES;
    this.fetchImpl = opts.fetchImpl ?? (url => fetch(url));
    this.now = opts.now ?? Date.now;
  }

  /** The upstream answer for `https://host/tail`, fetched once however many ask. `cachePath` is already proven inside `dir`. */
  fetchThrough(host: string, tail: string, cachePath: string): Promise<CdnAnswer> {
    const key = `${host}/${tail}`;
    const known = this.refused.get(key);
    if (known) {
      if (known.until > this.now()) return Promise.resolve({ kind: 'status', status: known.status });
      this.refused.delete(key);
    }
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const job = this.run(host, tail, key, cachePath).finally(() => this.inflight.delete(key));
    this.inflight.set(key, job);
    return job;
  }

  private async run(host: string, tail: string, key: string, cachePath: string): Promise<CdnAnswer> {
    await this.slot();
    try {
      const upstream = await this.fetchImpl(`https://${host}/${tail.split('/').map(encodeURIComponent).join('/')}`);
      if (!upstream.ok) {
        if (upstream.status === 403 || upstream.status === 404) this.remember(key, upstream.status);
        return { kind: 'status', status: upstream.status };
      }
      const declared = Number(upstream.headers.get('content-length') ?? 0);
      if (declared > MAX_FILE_BYTES) return { kind: 'status', status: 413 };
      const body = Buffer.from(await upstream.arrayBuffer());
      if (body.length > MAX_FILE_BYTES) return { kind: 'status', status: 413 };
      const contentType = upstream.headers.get('content-type') ?? 'application/octet-stream';
      await this.store(cachePath, body);
      return { kind: 'body', status: 200, body, contentType };
    } catch {
      return { kind: 'status', status: 502 };
    } finally {
      this.release();
    }
  }

  /** Remember a refusal, keeping the map small: expired entries go first, then the oldest. */
  private remember(key: string, status: number): void {
    const now = this.now();
    if (this.refused.size >= MAX_REFUSED_ENTRIES) {
      for (const [k, v] of this.refused) if (v.until <= now) this.refused.delete(k);
      while (this.refused.size >= MAX_REFUSED_ENTRIES) {
        const oldest = this.refused.keys().next().value;
        if (oldest === undefined) break;
        this.refused.delete(oldest);
      }
    }
    this.refused.set(key, { status, until: now + REFUSED_MEMORY_MS });
  }

  /** How many refusals are remembered (for tests). */
  get refusedCount(): number { return this.refused.size; }

  private slot(): Promise<void> {
    if (this.running < MAX_CONCURRENT_FETCHES) { this.running += 1; return Promise.resolve(); }
    return new Promise(resolve => this.waiting.push(() => { this.running += 1; resolve(); }));
  }

  private release(): void {
    this.running -= 1;
    this.waiting.shift()?.();
  }

  private async store(cachePath: string, body: Buffer): Promise<void> {
    await fs.promises.mkdir(path.dirname(cachePath), { recursive: true });
    // Write beside the target and rename, so a second request never reads half a file.
    const tmp = `${cachePath}.${process.pid}.${Math.random().toString(36).slice(2)}.part`;
    await fs.promises.writeFile(tmp, body);
    await fs.promises.rename(tmp, cachePath);
    if (this.bytes === null) this.bytes = await this.measure();
    else this.bytes += body.length;
    if (this.bytes > this.maxBytes) await this.trim();
  }

  private async list(): Promise<Array<{ file: string; size: number; mtime: number }>> {
    const out: Array<{ file: string; size: number; mtime: number }> = [];
    const walk = async (dir: string): Promise<void> => {
      let entries: fs.Dirent[];
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const file = path.join(dir, e.name);
        if (e.isDirectory()) await walk(file);
        else if (e.isFile()) {
          try { const st = await fs.promises.stat(file); out.push({ file, size: st.size, mtime: st.mtimeMs }); } catch { /* gone */ }
        }
      }
    };
    await walk(this.dir);
    return out;
  }

  private async measure(): Promise<number> {
    return (await this.list()).reduce((n, f) => n + f.size, 0);
  }

  /** Delete the oldest files until the cache is at 90% of its cap. Only files under the cache folder are touched. */
  async trim(): Promise<void> {
    if (this.trimming) return;
    this.trimming = true;
    try {
      const files = (await this.list()).sort((a, b) => a.mtime - b.mtime);
      let total = files.reduce((n, f) => n + f.size, 0);
      const target = this.maxBytes * 0.9;
      for (const f of files) {
        if (total <= target) break;
        try { await fs.promises.unlink(f.file); total -= f.size; } catch { /* gone */ }
      }
      this.bytes = total;
    } finally {
      this.trimming = false;
    }
  }
}

export function cacheLimitFromEnv(value: string | undefined): number {
  const mb = Number(value);
  return Number.isFinite(mb) && mb >= 16 ? Math.floor(mb) * 1024 * 1024 : DEFAULT_CACHE_BYTES;
}
