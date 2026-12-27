import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { findAppFile, isSameComputer } from '../../server/lib/seestar/appFileFinder';
import { seestarKeyRouter } from '../../server/routes/seestarKey';

let home: string;
let downloads: string;
const put = (name: string, body = 'not really an app', age = 0) => {
  const file = path.join(downloads, name);
  fs.writeFileSync(file, body);
  const at = new Date(Date.now() - age * 1000);
  fs.utimesSync(file, at, at);
};

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-home-'));
  downloads = path.join(home, 'Downloads');
  fs.mkdirSync(downloads);
  vi.spyOn(os, 'homedir').mockReturnValue(home);
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(home, { recursive: true, force: true }); });

describe('finding the downloaded Seestar app file', () => {
  it('takes the newest finished Seestar app and nothing else', async () => {
    expect(await findAppFile()).toBeNull();
    put('Seestar_2.0.apk', 'old', 60);
    put('Seestar_3.1.xapk', 'new', 5);
    put('Seestar_3.2.apk.crdownload');
    put('Seestar_3.3.apk', '');
    put('Seestar manual.pdf');
    put('OtherApp.apk');
    fs.symlinkSync('/etc/hosts', path.join(downloads, 'seestar-link.apk'));
    expect((await findAppFile())?.name).toBe('Seestar_3.1.xapk');
  });

  it('finds nothing when there is no Downloads folder', async () => {
    fs.rmSync(downloads, { recursive: true });
    expect(await findAppFile()).toBeNull();
  });

  it('knows a browser on this computer from one elsewhere or behind a proxy', () => {
    const from = (remoteAddress: string, headers = {}) => isSameComputer({ headers, socket: { remoteAddress } } as never);
    expect(from('127.0.0.1')).toBe(true);
    expect(from('::ffff:127.0.0.1')).toBe(true);
    expect(from('::1')).toBe(true);
    expect(from('203.0.113.9')).toBe(false);
    expect(from('127.0.0.1', { 'x-forwarded-for': '203.0.113.9' })).toBe(false);
  });
});

describe('/seestar/connection-key/downloaded', () => {
  let server: http.Server;
  let base = '';
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use(apiEnvelope);
    app.use((req, _res, next) => { req.userRole = req.headers['x-role'] === 'viewer' ? 'viewer' : 'admin'; next(); });
    app.use('/', seestarKeyRouter);
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
  const get = async (headers: Record<string, string> = {}) => (await fetch(`${base}/downloaded`, { headers })).json();

  it('tells an admin at this computer the name only', async () => {
    put('Seestar.apk');
    expect((await get()).data).toEqual({ name: 'Seestar.apk' });
    expect((await get({ 'x-forwarded-for': '203.0.113.9' })).data).toEqual({ name: null });
    expect((await fetch(`${base}/downloaded`, { headers: { 'x-role': 'viewer' } })).status).toBe(403);
  });

  it('says what is wrong with a file it cannot use, and leaves it there', async () => {
    expect((await fetch(`${base}/downloaded`, { method: 'POST' })).status).toBe(404);
    put('Seestar.apk');
    const res = await fetch(`${base}/downloaded`, { method: 'POST' });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('NOT_AN_APK');
    expect(fs.existsSync(path.join(downloads, 'Seestar.apk'))).toBe(true);
  });
});
