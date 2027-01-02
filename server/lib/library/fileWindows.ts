/**
 * Goes through every file row in small windows, letting other requests in between. For background jobs and counts that
 * really have to look at the whole library.
 */
import db from '../db.js';

/** Rows (by id) per window: a few milliseconds of work on a warm disk. */
const WINDOW = 2000;
const newestIdStmt = db.prepare<[], { id: number }>('SELECT id FROM libraryFiles ORDER BY id DESC LIMIT 1');

/** Each window as `id > above AND id <= upTo`, newest rows first unless asked otherwise. */
export async function* fileWindows(order: 'newest' | 'oldest' = 'newest'): AsyncGenerator<{ above: number; upTo: number }> {
  const last = newestIdStmt.get()?.id ?? 0;
  const count = Math.ceil(last / WINDOW);
  for (let i = 0; i < count; i++) {
    const n = order === 'newest' ? count - 1 - i : i;
    yield { above: n * WINDOW, upTo: (n + 1) * WINDOW };
    await new Promise<void>(resolve => setImmediate(resolve));
  }
}

/** Up to `limit` rows from `read`, which gets one window at a time and returns its rows in the same order. */
export async function collectFromWindows<T>(
  read: (above: number, upTo: number) => T[], limit: number, order: 'newest' | 'oldest' = 'newest',
): Promise<T[]> {
  const out: T[] = [];
  for await (const { above, upTo } of fileWindows(order)) {
    out.push(...read(above, upTo));
    if (out.length >= limit) return out.slice(0, limit);
  }
  return out;
}
