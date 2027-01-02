/**
 * Asks SQLite whether the database file is sound (`PRAGMA quick_check`). Changes nothing.
 *
 * The check reads the whole file and SQLite is synchronous, so it runs on a worker thread. A packaged executable cannot
 * load the database module in a worker; there it goes table by table and lets other requests in between.
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import db from './db.js';
import { DATA_DIR } from './paths.js';
import { log } from './logger.js';

/** SQLite's own words for each fault, at most this many. Empty when the database is sound. */
const MAX_FAULTS = 20;

/** The worker, as source: a file of its own would have to be an entry of every packaged build. */
const WORKER = `
const { workerData: d, parentPort } = require('node:worker_threads');
const Database = require(d.module);
const db = new Database(d.file, { readonly: true, fileMustExist: true });
try { parentPort.postMessage(db.pragma('quick_check(' + d.max + ')').map(r => String(r.quick_check))); }
catch (err) {
  if (!String(err.code).startsWith('SQLITE_CORRUPT')) throw err;
  parentPort.postMessage([err.message]);
}
finally { db.close(); }
`;

const faultsIn = (lines: string[]): string[] => lines.filter(line => line !== 'ok');

function checkOnWorker(): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const module = createRequire(import.meta.url).resolve('better-sqlite3');
    const worker = new Worker(WORKER, { eval: true, workerData: { module, file: path.join(DATA_DIR, 'nebulis.db'), max: MAX_FAULTS } });
    worker.once('message', (lines: string[]) => resolve(faultsIn(lines)));
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error(`The database check stopped (exit code ${code})`)));
  });
}

export async function checkTableByTable(): Promise<string[]> {
  const faults: string[] = [];
  const tables = db.prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
  for (const { name } of tables) {
    const rows = db.prepare<[], { quick_check: string }>(`PRAGMA quick_check("${name.replaceAll('"', '""')}")`).all();
    faults.push(...faultsIn(rows.map(r => r.quick_check)));
    if (faults.length >= MAX_FAULTS) break;
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  return faults.slice(0, MAX_FAULTS);
}

export async function checkDatabase(): Promise<string[]> {
  let faults: string[];
  try {
    faults = await checkOnWorker();
  } catch (err) {
    log.info({ err: err instanceof Error ? err.message : String(err) }, '[database-check] no worker, checking table by table');
    faults = await checkTableByTable();
  }
  if (faults.length > 0) log.error({ faults }, '[database-check] the database is damaged');
  return faults;
}
