import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { authRouter } from '../../server/routes/auth';
import { registerUser, updateUserPassword, createApiKeyForUser } from '../../server/lib/auth';
import db from '../../server/lib/db';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { DATA_DIR } from '../../server/lib/paths';
import { generateDeviceToken, getUserById, loginUser, verifyToken } from '../../server/lib/auth';

// /auth/me used to only verify the JWT signature/expiry — a token issued
// before a password change (which bumps tokenVersion) still passed this
// "is my session valid?" probe, unlike every other authenticated route,
// which goes through middleware/auth.ts's tokenVersion check. Mounts the
// real router (plain express + http + fetch, mirroring routeDecoding.test.ts)
// so this exercises the actual route wiring, not just the underlying
// verifyToken()/getUserTokenVersion() functions in isolation.
let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use('/', authRouter);

  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
});

beforeEach(() => {
  db.prepare('DELETE FROM users').run();
});

async function getMe(token: string) {
  const res = await fetch(`${baseUrl}/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: res.status, body: await res.json() as { ok: boolean; data: unknown; error?: { code: string } } };
}

describe('GET /auth/me', () => {
  it('accepts a freshly issued token', async () => {
    const { token } = await registerUser('meuser', 'password123');
    const { status, body } = await getMe(token);
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
  });

  it('rejects a token issued before a password change (stale tokenVersion)', async () => {
    const { token, user } = await registerUser('staleuser', 'password123');
    // Bumps tokenVersion in the DB; the already-issued token still carries the old one.
    await updateUserPassword(user.id, 'newpassword456');

    const { status, body } = await getMe(token);
    expect(status).toBe(401);
    expect(body.error?.code).toBe('SESSION_INVALIDATED');
  });

  it('sets an httpOnly session cookie on login and accepts it on /me', async () => {
    await registerUser('cookieuser', 'password123');
    const login = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'cookieuser', password: 'password123' }),
    });
    expect(login.status).toBe(200);
    const setCookie = login.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('nebulis_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    const cookie = setCookie.split(';')[0];
    const me = await fetch(`${baseUrl}/me`, { headers: { cookie } });
    expect(me.status).toBe(200);
    expect((await me.json() as { data: { username: string } }).data.username).toBe('cookieuser');

    const out = await fetch(`${baseUrl}/logout`, { method: 'POST', headers: { cookie } });
    expect(out.status).toBe(200);
    expect(out.headers.get('set-cookie') ?? '').toMatch(/nebulis_session=;/);
    // A copy of the cookie made before signing out is no use either.
    expect((await fetch(`${baseUrl}/me`, { headers: { cookie } })).status).toBe(401);
  });

  it('signing out ends that sign-in and no other', async () => {
    const { token } = await registerUser('twodevices', 'password123');
    const other = await loginUser('twodevices', 'password123');
    await fetch(`${baseUrl}/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    expect(() => verifyToken(token)).toThrow();
    expect((await getMe(token)).status).toBe(401);
    expect((await getMe(other.token)).status).toBe(200);
  });

  it('ends a token from before sign-ins had an id, and leaves a paired device connected', async () => {
    const { user } = await registerUser('olduser', 'password123');
    // A login token without its `sid`, as every one was before.
    const secret = process.env.JWT_SECRET || fs.readFileSync(path.join(DATA_DIR, '.jwt-secret'), 'utf8').trim();
    const old = jwt.sign({ userId: user.id, username: user.username, role: 'admin', tokenVersion: 0 }, secret, { expiresIn: '30d' });
    const device = generateDeviceToken(getUserById(user.id)!, 'device-1');
    expect(verifyToken(old).userId).toBe(user.id);
    for (const t of [old, device]) await fetch(`${baseUrl}/logout`, { method: 'POST', headers: { Authorization: `Bearer ${t}` } });
    expect(() => verifyToken(old)).toThrow();
    expect(verifyToken(device).jti).toBe('device-1');
  });

  it('rejects a request with no token', async () => {
    const res = await fetch(`${baseUrl}/me`);
    expect(res.status).toBe(401);
    const body = await res.json() as { error?: { code: string } };
    expect(body.error?.code).toBe('NO_TOKEN');
  });
});

describe('GET /auth/me with a personal API key', () => {
  it('answers who the key acts as, with its role', async () => {
    const { user } = await registerUser('keyowner', 'password123');
    const { apiKey: key } = createApiKeyForUser(user.id, 'script');
    for (const headers of [{ 'X-API-Key': key }, { Authorization: `Bearer ${key}` }]) {
      const res = await fetch(`${baseUrl}/me`, { headers });
      const body = await res.json() as { ok: boolean; data: { username: string; role: string; viaApiKey: boolean } };
      expect(res.status).toBe(200);
      expect(body.data).toMatchObject({ username: 'keyowner', role: user.role, viaApiKey: true });
    }
  });

  it('rejects an unknown key', async () => {
    const res = await fetch(`${baseUrl}/me`, { headers: { 'X-API-Key': 'neb-0000' } });
    const body = await res.json() as { ok: boolean; error: { code: string } };
    expect(res.status).toBe(401);
    expect(body.error.code).toBe('INVALID_API_KEY');
  });
});
