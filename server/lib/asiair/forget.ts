/**
 * Drops what was read from one ASIAIR's logs, rows and kept copies, when its telescope profile is deleted. Apart from
 * captureLog.ts so telescopes.ts can call it without importing the module that imports telescopes.ts. The logbook
 * entries stay: once written they are the user's.
 */
import fs from 'fs';
import path from 'path';
import db from '../db.js';
import { DATA_DIR } from '../paths.js';

export const ASIAIR_LOG_DIR = path.join(DATA_DIR, 'asiair-logs');

const TABLES = ['asiairLogFiles', 'asiairEvents', 'asiairGuideRuns', 'asiairLogbookPosted'] as const;

export function forgetAsiairLogs(telescopeId: string): void {
  for (const table of TABLES) db.prepare(`DELETE FROM ${table} WHERE telescopeId = ?`).run(telescopeId);
  // The id names a folder: only ever remove one directly inside the log folder.
  const dir = path.join(ASIAIR_LOG_DIR, telescopeId);
  if (path.dirname(dir) === ASIAIR_LOG_DIR) fs.rmSync(dir, { recursive: true, force: true });
}
