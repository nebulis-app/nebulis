import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { authRouter } from '../../server/routes/auth';
import db from '../../server/lib/db';

// The web app keeps no token: it relies on the httpOnly session cookie the server sets in the
// response. Login set it, first-user registration did not, so the setup wizard created the
// account and then every later step (including Finish Setup) went out with no credentials.
let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use('/', authRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
});

beforeEach(() => {
  db.prepare('DELETE FROM users').run();
});

describe('POST /auth/register', () => {
  it('signs the first user in with the httpOnly session cookie, like login does', async () => {
    const res = await fetch(`${baseUrl}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'firstuser', password: 'password123' }),
    });
    expect(res.status).toBe(200);
    const cookie = res.headers.getSetCookie().join(';');
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);

    const me = await fetch(`${baseUrl}/me`, { headers: { Cookie: cookie.split(';')[0] } });
    expect(me.status).toBe(200);
  });
});
