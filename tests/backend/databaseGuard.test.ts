/** A lost or damaged database stops the server with a page, where it used to start as a new install or crash. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import fs from 'fs';
import net from 'net';
import path from 'path';
import Database from 'better-sqlite3';
import { findDatabaseProblem, renderGuardPage } from '../../server/lib/databaseGuard';
import { GUARD_TEXT, type GuardLanguage } from '../../server/lib/databaseGuardText';

let dir: string;
const at = (name: string) => path.join(dir, name);
const ranBefore = () => fs.writeFileSync(at('.last-version'), '2.4.0\n');

function makeDatabase(): void {
  const db = new Database(at('nebulis.db'));
  db.pragma('journal_mode = WAL');
  db.exec('CREATE TABLE notes (body TEXT)');
  const add = db.prepare('INSERT INTO notes VALUES (?)');
  for (let i = 0; i < 200; i++) add.run('x'.repeat(500));
  db.close();
}

beforeEach(() => {
  const root = path.join(process.cwd(), '.test-tmp');
  fs.mkdirSync(root, { recursive: true });
  dir = fs.mkdtempSync(path.join(root, 'nebulis-dbguard-test-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('findDatabaseProblem', () => {
  it('lets a new install start', () => {
    expect(findDatabaseProblem(dir)).toBeNull();
  });
  it('lets a healthy database start', () => {
    ranBefore();
    makeDatabase();
    expect(findDatabaseProblem(dir)).toBeNull();
  });
  it('calls a file that is gone, or empty, missing once Nebulis has run there', () => {
    ranBefore();
    expect(findDatabaseProblem(dir)).toBe('missing');
    fs.writeFileSync(at('nebulis.db'), '');
    expect(findDatabaseProblem(dir)).toBe('missing');
  });
  it.each(['.jwt-secret', '.data-key'])('knows an earlier run by %s, when the version was never written', name => {
    // `.last-version` waits for the backup before an upgrade, so a full disk leaves an old install without it.
    fs.writeFileSync(at(name), 'x');
    expect(findDatabaseProblem(dir)).toBe('missing');
  });
  it('calls a file that is not a database damaged, and leaves it alone', () => {
    fs.writeFileSync(at('nebulis.db'), 'not a database');
    expect(findDatabaseProblem(dir)).toBe('damaged');
    expect(fs.readFileSync(at('nebulis.db'), 'utf8')).toBe('not a database');
    expect(fs.readdirSync(dir)).toEqual(['nebulis.db']);
  });
  it('calls a database cut short, as by a copy that did not finish, damaged', () => {
    makeDatabase();
    fs.truncateSync(at('nebulis.db'), 8192);
    expect(findDatabaseProblem(dir)).toBe('damaged');
  });
});

describe('the page', () => {
  const backup = { name: 'nebulis-db-20261216T120000.000Z-v2.4.0-upgrade.db', createdAt: Date.UTC(2026, 11, 16, 12) };

  it.each(Object.keys(GUARD_TEXT))('names the backup and its date in %s, with nothing left to fill in', language => {
    const html = renderGuardPage(language as GuardLanguage, { problem: 'missing', backup, dataDir: '/data' });
    expect(html).toContain(`<code>backups/${backup.name}</code>`);
    expect(html).toContain('2026');
    expect(html).not.toMatch(/\{\{|`/);
  });
  it('keeps the folder path from other computers, and escapes it', () => {
    expect(renderGuardPage('en', { problem: 'damaged', backup: null, dataDir: null })).toContain('Open this page on the computer');
    expect(renderGuardPage('en', { problem: 'damaged', backup: null, dataDir: '/a/<b>' })).toContain('/a/&lt;b&gt;');
  });
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().once('error', reject).listen(0, () => {
      const address = probe.address();
      probe.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(new Error('no port'))));
    });
  });
}

/** The first thing the server says, or undefined when it ends without saying anything. */
async function firstAnswer(server: ChildProcess, port: number): Promise<Response | undefined> {
  for (let i = 0; i < 200 && server.exitCode === null; i++) {
    const page = await fetch(`http://127.0.0.1:${port}/`).catch(() => undefined);
    if (page) return page;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  return undefined;
}

describe('the server', () => {
  let child: ChildProcess | undefined;
  afterEach(async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise(resolve => child?.once('exit', resolve));
    child.kill('SIGKILL');
    await gone;
  });

  it('answers with the page, makes no database, and stops when told to', { timeout: 60_000 }, async () => {
    ranBefore();
    const port = await freePort();
    child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      env: { ...process.env, DATA_DIR: dir, LOGS_DIR: at('logs'), PORT: String(port), NEBULIS_TEST_MODE: '1' },
      stdio: 'ignore',
    });
    const get = (url: string, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}${url}`, { headers });
    let page: Response | undefined;
    for (let i = 0; i < 200 && !page; i++) {
      page = await get('/', { 'Accept-Language': 'de-DE,de;q=0.9,en;q=0.5' }).catch(() => undefined);
      if (!page) await new Promise(resolve => setTimeout(resolve, 200));
    }
    expect(page?.status).toBe(503);
    const html = await page?.text();
    expect(html).toContain(GUARD_TEXT.de.title);
    expect(html).toContain(dir);
    expect(await (await get('/', { 'X-Forwarded-For': '203.0.113.9' })).text()).not.toContain(dir);

    const api = await get('/api/v1/health');
    expect(api.status).toBe(503);
    expect(await api.json()).toMatchObject({ ok: false, data: null, error: { code: 'DATABASE_UNAVAILABLE' } });

    expect(fs.existsSync(at('nebulis.db'))).toBe(false);
    expect(fs.readFileSync(at('logs/server.log'), 'utf8')).toContain('is missing, but Nebulis has run here before');

    const gone = new Promise<string | null>(resolve => child?.once('exit', (_code, signal) => resolve(signal)));
    child.kill('SIGTERM');
    expect(await gone).toBe('SIGTERM');
  });

  it('shows the page when a damaged page is only found while the database is being opened', { timeout: 60_000 }, async () => {
    const env = { ...process.env, DATA_DIR: dir, LOGS_DIR: at('logs'), NEBULIS_TEST_MODE: '1' };
    spawnSync(process.execPath, ['--import', 'tsx', '-e', "import('./server/lib/db.ts').then(() => process.exit(0))"], { env });
    // Garbage over the first page of one table. The header and the table list stay readable, as in a bad disk sector.
    const db = new Database(at('nebulis.db'));
    db.pragma('wal_checkpoint(TRUNCATE)');
    const pageSize = db.pragma('page_size', { simple: true }) as number;
    const { rootpage } = db.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'libraryFiles'").get() as { rootpage: number };
    db.close();
    const fd = fs.openSync(at('nebulis.db'), 'r+');
    fs.writeSync(fd, Buffer.alloc(pageSize, 0xab), 0, pageSize, (rootpage - 1) * pageSize);
    fs.closeSync(fd);
    expect(findDatabaseProblem(dir)).toBeNull();

    const port = await freePort();
    child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      env: { ...env, PORT: String(port) }, stdio: 'ignore',
    });
    const page = await firstAnswer(child, port);
    expect(page?.status).toBe(503);
    expect(await page?.text()).toContain(GUARD_TEXT.en.title);
    expect(fs.readFileSync(at('logs/server.log'), 'utf8')).toContain('is damaged');
  });
});
