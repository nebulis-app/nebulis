import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

/**
 * The stacking engine runs in worker threads. If one of its files reached the database, every worker would open it, run its
 * migrations and take a backup. Only these files, which run on the main thread, may touch the app.
 */
const APP_SIDE = ['stackPlan.ts', 'stackStore.ts', 'stackJobs.ts', 'stackSave.ts', 'renderOffThread.ts'];
const SERVER = path.resolve(__dirname, '../../../server');
const FORBIDDEN = ['lib/db.ts', 'lib/paths.ts', 'lib/logger.ts', 'lib/localLibrary.ts'];
const IMPORT_RE = /^\s*(?:import|export)\s+(type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;

/** The chain of imports from `start` to something it may not reach, or null. */
function forbiddenChain(start: string): string[] | null {
  const queue = [[start]], seen = new Set([start]);
  for (let chain = queue.shift(); chain; chain = queue.shift()) {
    const file = chain[chain.length - 1];
    if (FORBIDDEN.includes(path.relative(SERVER, file))) return chain;
    for (const m of fs.readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
      if (m[1]) continue;
      if (m[2] === 'express' || m[2] === 'better-sqlite3') return [...chain, m[2]];
      const next = path.resolve(path.dirname(file), m[2].replace(/\.js$/, '.ts'));
      if (!m[2].startsWith('.') || seen.has(next) || !fs.existsSync(next)) continue;
      seen.add(next);
      queue.push([...chain, next]);
    }
  }
  return null;
}

describe('the stacking engine stays apart from the app', () => {
  const folder = path.join(SERVER, 'lib/stacking');
  const files = fs.readdirSync(folder).filter(f => f.endsWith('.ts') && !APP_SIDE.includes(f));
  it('finds the engine', () => { expect(files).toContain('engine.ts'); expect(files).toContain('stackWorker.ts'); });
  it.each(files)('%s never reaches the database, paths, the logger or Express', file => {
    expect(forbiddenChain(path.join(folder, file))?.map(f => path.relative(SERVER, f)).join(' -> ') ?? null).toBeNull();
  });
});
