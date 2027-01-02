/**
 * Refuses to start on a lost or damaged database.
 *
 * SQLite makes a missing file on open, so a server whose nebulis.db had vanished used to boot as a brand-new install:
 * no accounts, and whoever opened it first became the administrator. A damaged file crashed it instead, with nothing
 * to read but a log. Now both show a page that says what happened and how to put a backup back, and touch no file.
 *
 * Runs from databaseGuardBoot.ts, before db.ts opens the database, so nothing here may import db.ts.
 *
 * The packaged servers are CommonJS bundles, where a module cannot wait for a promise. So the page is served by a
 * worker thread and this thread sleeps, which keeps every later import (db.ts among them) from running.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { GUARD_TEXT, type GuardLanguage } from './databaseGuardText.js';

export type DatabaseProblem = 'missing' | 'damaged';

const GUIDE_URL = 'https://github.com/nebulis-app/nebulis/blob/main/docs/BACKUP.md';
const SQLITE_HEADER = 'SQLite format 3\0';
/**
 * Files only an install that has opened its database leaves behind. More than one, because none is certain:
 * `.last-version` is held back while the backup before an upgrade fails, and the other two are not written when
 * JWT_SECRET and DATA_KEY are set. Starting over on purpose means moving all of them (databaseGuardText.ts).
 */
const RAN_BEFORE = ['.last-version', '.jwt-secret', '.data-key'];

/** The first bytes of a file and its size, or null when there is no file. Any other error is the caller's. */
function readHead(file: string): { head: string; size: number } | null {
  let fd: number;
  try {
    fd = fs.openSync(file, 'r');
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null;
    throw err;
  }
  try {
    const buffer = Buffer.alloc(SQLITE_HEADER.length);
    const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return { head: buffer.toString('latin1', 0, read), size: fs.fstatSync(fd).size };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * What is wrong with the database in `dataDir`, or null when the server may start. `RAN_BEFORE` tells a lost database
 * from a new install. A file that cannot be opened for another reason (permissions, a disk that is not ready) is not
 * called damaged: db.ts reports that as it always has.
 */
export function findDatabaseProblem(dataDir: string, nativeBinding?: string): DatabaseProblem | null {
  const file = path.join(dataDir, 'nebulis.db');
  let found: ReturnType<typeof readHead>;
  try {
    found = readHead(file);
  } catch {
    return null;
  }
  if (!found || found.size === 0) {
    return RAN_BEFORE.some(name => fs.existsSync(path.join(dataDir, name))) ? 'missing' : null;
  }
  if (found.head !== SQLITE_HEADER) return 'damaged';
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true, ...(nativeBinding ? { nativeBinding } : {}) });
    try {
      db.prepare('SELECT count(*) FROM sqlite_master').get();
    } finally {
      db.close();
    }
    return null;
  } catch (err) {
    const code = err instanceof Database.SqliteError ? err.code : '';
    return code === 'SQLITE_NOTADB' || code.startsWith('SQLITE_CORRUPT') ? 'damaged' : null;
  }
}

export interface GuardPage {
  problem: DatabaseProblem;
  /** The newest backup Nebulis made itself, if there is one. */
  backup: { name: string; createdAt: number } | null;
  /** Shown only on the server's own computer: it can hold the owner's account name. Null leaves it out. */
  dataDir: string | null;
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const withCode = (text: string): string => escapeHtml(text).replace(/`([^`]+)`/g, (_, name: string) => `<code${name.length < 20 ? ' class="short"' : ''}>${name}</code>`);

const STYLE = `
:root{color-scheme:light dark;--bg:#f8fafc;--card:#fff;--edge:#e2e8f0;--ink:#0f172a;--soft:#475569;--code:#f1f5f9;--link:#92400e}
@media(prefers-color-scheme:dark){:root{--bg:#0e0f11;--card:#1a1b1f;--edge:#2e3036;--ink:#f4f4f5;--soft:#c4c5ca;--code:#2a2b30;--link:#fbbf24}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:100%;max-width:640px;padding:28px;border:1px solid var(--edge);border-radius:24px;background:var(--card)}
h1{margin:0 0 12px;font-size:24px;line-height:1.25}h2{margin:24px 0 8px;font-size:17px}
p{margin:0 0 12px}ol{margin:0;padding-left:22px}li{margin:0 0 8px}
.soft{color:var(--soft);font-size:14px}
code{padding:1px 5px;border-radius:6px;background:var(--code);font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;overflow-wrap:anywhere}code.short{white-space:nowrap}
a{color:var(--link)}`;

export function renderGuardPage(language: GuardLanguage, { problem, backup, dataDir }: GuardPage): string {
  const text = GUARD_TEXT[language];
  const restore = backup
    ? text.copyBackup
      .replace('{{name}}', () => backup.name)
      .replace('{{date}}', () => new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(backup.createdAt))
    : text.noBackup;
  const steps = [text.stop, text.moveAside, restore, text.start].map(step => `<li>${withCode(step)}</li>`).join('');
  const folder = dataDir === null
    ? escapeHtml(text.folderHidden)
    : `${escapeHtml(text.folder)}: <code>${escapeHtml(dataDir)}</code>`;
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<title>${escapeHtml(text.title)}</title><style>${STYLE}</style></head><body><main>`
    + `<h1>${escapeHtml(text.title)}</h1><p>${escapeHtml(text[problem])}</p><p>${escapeHtml(text.holds)}</p>`
    + `<h2>${escapeHtml(text.stepsTitle)}</h2><ol>${steps}</ol><p class="soft" style="margin-top:16px">${folder}</p>`
    + `<p class="soft">${withCode(text.startOver)}</p>`
    + `<p class="soft" style="margin:0"><a href="${GUIDE_URL}" rel="noreferrer">${escapeHtml(text.guide)}</a></p></main></body></html>`;
}

/** The worker, as source: a file of its own would have to be an entry of every packaged build. It may not log, because
 *  a worker's output goes through the main thread, which is asleep. */
const WORKER = `
const http = require('node:http');
const { workerData: d } = require('node:worker_threads');
const state = new Int32Array(d.state);
const isOwnComputer = req => {
  if (req.headers['x-forwarded-for'] || req.headers.forwarded) return false;
  const address = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  return address === '::1' || address.startsWith('127.');
};
const languageOf = req => (req.headers['accept-language'] || '').split(',')
  .map(part => { const [tag, q] = part.trim().split(';q='); return { id: tag.slice(0, 2).toLowerCase(), q: q ? Number(q) : 1 }; })
  .sort((a, b) => b.q - a.q).map(l => l.id).find(id => Object.hasOwn(d.pages, id)) || 'en';
const server = http.createServer((req, res) => {
  const language = languageOf(req);
  const api = /^\\/api(\\/|\\?|$)/.test(req.url);
  res.writeHead(503, {
    'Content-Type': api ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8',
    'Cache-Control': 'no-store', Vary: 'Accept-Language', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  });
  if (req.method === 'HEAD') return res.end();
  res.end(api ? d.api[language] : d.pages[language][isOwnComputer(req) ? 'own' : 'other']);
});
server.on('error', () => { Atomics.store(state, 0, 1); Atomics.notify(state, 0); });
server.listen(Number(d.port));
`;

/** Shows the page on the server's port until the process is stopped. Returns only when the port cannot be used. */
export function serveGuardPage(page: GuardPage & { dataDir: string }, port: number | string, inContainer: boolean): void {
  const languages = Object.keys(GUARD_TEXT).filter((id): id is GuardLanguage => id in GUARD_TEXT);
  const elsewhere = { ...page, dataDir: inContainer ? page.dataDir : null };
  const state = new SharedArrayBuffer(4);
  new Worker(WORKER, {
    eval: true,
    workerData: {
      port,
      state,
      pages: Object.fromEntries(languages.map(id => [id, { own: renderGuardPage(id, page), other: renderGuardPage(id, elsewhere) }])),
      api: Object.fromEntries(languages.map(id => [id, JSON.stringify({
        ok: false,
        data: null,
        error: { code: 'DATABASE_UNAVAILABLE', message: `${GUARD_TEXT[id].title}. ${GUARD_TEXT[id][page.problem]}` },
      })])),
    },
  });
  Atomics.wait(new Int32Array(state), 0, 0);
}
