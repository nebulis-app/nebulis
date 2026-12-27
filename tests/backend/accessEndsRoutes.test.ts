import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { authRouter } from '../../server/routes/auth';
import { pairRouter } from '../../server/routes/pair';
import { devicesRouter } from '../../server/routes/devices';
import { registerUser } from '../../server/lib/auth';
import { approvePairing, isDeviceActive, listDevicesForUser, pollPairing, startPairing } from '../../server/lib/devicePairing';
import db from '../../server/lib/db';

/** Access that has to end, or never start, at the route: a password reset or a removal signs out a paired device, and pairing
 *  needs a login. */

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'test';
    const role = req.headers['x-test-role'];
    if (role !== 'none') {
      req.userId = 'admin-id';
      req.username = 'admin';
      req.userRole = role === 'viewer' ? 'viewer' : 'admin';
    }
    next();
  });
  app.use('/auth', authRouter);
  app.use('/pair', pairRouter);
  app.use('/devices', devicesRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));

beforeEach(() => {
  for (const table of ['connectedDevices', 'devicePairings', 'users']) db.prepare(`DELETE FROM ${table}`).run();
});

async function call(method: string, url: string, body?: unknown, role?: 'viewer' | 'none') {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(role ? { 'x-test-role': role } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.status;
}

async function pairedDevice() {
  const { user } = await registerUser('phoneowner', 'password123', 'Phone Owner');
  const { userCode, deviceCode } = startPairing('Phone');
  approvePairing(userCode, user.id);
  pollPairing(deviceCode);
  const [device] = listDevicesForUser(user.id);
  return { userId: user.id, deviceId: device.id };
}

describe('PUT /auth/users/:id/password', () => {
  it('signs out the devices paired to that user', async () => {
    const { userId, deviceId } = await pairedDevice();
    expect(isDeviceActive(deviceId)).toBe(true);
    expect(await call('PUT', `/auth/users/${userId}/password`, { password: 'a-new-password-1' })).toBe(200);
    expect(isDeviceActive(deviceId)).toBe(false);
  });

  it('refuses a viewer, and the device stays signed in', async () => {
    const { userId, deviceId } = await pairedDevice();
    expect(await call('PUT', `/auth/users/${userId}/password`, { password: 'a-new-password-1' }, 'viewer')).toBe(403);
    expect(isDeviceActive(deviceId)).toBe(true);
  });
});

describe('approving a device', () => {
  it('needs a signed-in user', async () => {
    const { userCode, deviceCode } = startPairing('TV');
    expect(await call('GET', `/pair/lookup?userCode=${userCode}`, undefined, 'none')).toBe(401);
    expect(await call('POST', '/pair/approve', { userCode }, 'none')).toBe(401);
    expect(pollPairing(deviceCode).status).toBe('pending');
  });
});

describe('removing a paired device', () => {
  async function ownedBy(userId: 'admin-id' | 'someone-else') {
    const { userId: realId, deviceId } = await pairedDevice();
    // The routes act for the signed-in id, so the device is moved to the one this test wants as its owner.
    db.prepare('UPDATE connectedDevices SET userId = ? WHERE id = ?').run(userId === 'admin-id' ? userId : realId, deviceId);
    return deviceId;
  }

  it('signs out your own device', async () => {
    const id = await ownedBy('admin-id');
    expect(await call('DELETE', `/devices/${id}`, undefined, 'viewer')).toBe(200);
    expect(isDeviceActive(id)).toBe(false);
  });

  it("does not let you remove somebody else's device by its id", async () => {
    const id = await ownedBy('someone-else');
    expect(await call('DELETE', `/devices/${id}`, undefined, 'viewer')).toBe(404);
    expect(await call('PATCH', `/devices/${id}`, { name: 'Mine now' }, 'viewer')).toBe(404);
    expect(isDeviceActive(id)).toBe(true);
  });

  it("lets an admin remove anyone's device, and nobody else", async () => {
    const id = await ownedBy('someone-else');
    expect(await call('DELETE', `/devices/admin/${id}`, undefined, 'viewer')).toBe(403);
    expect(await call('DELETE', `/devices/admin/${id}`, undefined, 'none')).toBe(401);
    expect(isDeviceActive(id)).toBe(true);
    expect(await call('DELETE', `/devices/admin/${id}`)).toBe(200);
    expect(isDeviceActive(id)).toBe(false);
  });
});
