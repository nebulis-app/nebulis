/** Checks the database before anything opens it, and stops the start when it is lost or damaged (databaseGuard.ts). */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { findDatabaseProblem, serveGuardPage, type DatabaseProblem } from './databaseGuard.js';
import { listDatabaseBackups } from './dbBackup.js';
import { DATA_DIR, LOGS_DIR } from './paths.js';

// The packaged binary keeps the native module beside it, as in db.ts.
const nativeBinding = 'pkg' in process ? path.join(path.dirname(process.execPath), 'better_sqlite3.node') : undefined;
const problem = findDatabaseProblem(DATA_DIR, nativeBinding);

/** Shows the page in place of the server. Does not return while the page is up. */
function refuseToStart(problem: DatabaseProblem): void {
  const backup = listDatabaseBackups().at(0) ?? null;
  const port = process.env.PORT || 3002;
  const log = (message: string): void => {
    const line = `[database] ${message}`;
    // Written straight away: this thread is about to sleep, and the logger is not up yet.
    try { fs.writeSync(2, `${line}\n`); } catch { /* no console */ }
    try { fs.appendFileSync(path.join(LOGS_DIR, 'server.log'), `${JSON.stringify({ level: 60, time: Date.now(), msg: line })}\n`); } catch { /* read-only logs */ }
  };
  const file = path.join(DATA_DIR, 'nebulis.db');
  log(problem === 'missing'
    ? `${file} is missing, but Nebulis has run here before. Not starting, so that no empty database is made in its place.`
    : `${file} is damaged and cannot be read. Not starting.`);
  log(backup ? `Newest backup: ${backup.path}` : 'No backup found in the backups folder.');
  log(`How to restore it is shown on port ${port}, and in docs/BACKUP.md.`);
  serveGuardPage({ problem, backup, dataDir: DATA_DIR }, port, fs.existsSync('/app/data'));
  log(`Port ${port} could not be used, so the page cannot be shown.`);
  process.exit(1);
}

/**
 * The check above reads only the header and the table list, so that a start does not read the whole database. A bad
 * page deeper in the file is found when db.ts first touches it, as an uncaught error. This only watches (the logger
 * still ends the process for every other error), and stops watching once the server is listening: after that the
 * port is the server's own, and it cannot show this page.
 */
function onStartupError(err: Error): void {
  const code = err instanceof Database.SqliteError ? err.code : '';
  if (code === 'SQLITE_NOTADB' || code.startsWith('SQLITE_CORRUPT')) refuseToStart('damaged');
}

/** Called by index.ts when the server is up. */
export function startupFinished(): void {
  process.off('uncaughtExceptionMonitor', onStartupError);
}

if (problem) refuseToStart(problem);
else process.on('uncaughtExceptionMonitor', onStartupError);
