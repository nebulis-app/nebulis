import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import jwt from 'jsonwebtoken';

// Regression tests for the 2026-11-22 full code review: C3, H4, M9, M10.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-auditfixes-test-'));
  process.env.DATA_DIR = dir;
  process.env.JWT_SECRET = 'audit-fixes-test-secret-0123456789abcdef';
  return dir;
});

const smbControl = vi.hoisted(() => ({ fail: false }));
vi.mock('../../server/lib/smb', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/smb')>();
  return {
    ...actual,
    smbListDir: ((...args: Parameters<typeof actual.smbListDir>) => {
      if (smbControl.fail) return Promise.reject(new Error('STATUS_NETWORK_NAME_DELETED'));
      return actual.smbListDir(...args);
    }) as typeof actual.smbListDir,
  };
});

import fs from 'fs';
import { verifyToken } from '../../server/lib/auth';
import { apiAuth } from '../../server/middleware/auth';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import { claimImportLock, releaseImportLock } from '../../server/lib/library/import';
import { listObjectImportFiles, type ObjectToImport } from '../../server/lib/library/importListing';
import { createProfile } from '../../server/lib/telescopes';

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('M9: JWTs are pinned to HS256', () => {
  const secret = process.env.JWT_SECRET!;
  const payload = { userId: 'u1', username: 'alice', role: 'admin' };

  it('accepts an HS256 token', () => {
    const token = jwt.sign(payload, secret, { algorithm: 'HS256' });
    expect(verifyToken(token)).toMatchObject({ userId: 'u1', role: 'admin' });
  });

  it('rejects a token signed with another HMAC algorithm', () => {
    const token = jwt.sign(payload, secret, { algorithm: 'HS384' });
    expect(() => verifyToken(token)).toThrow();
  });
});

describe('M10: pack-debug needs a credential', () => {
  it('does not bypass auth on a fresh-user install', () => {
    const res = { apiError: vi.fn() };
    const next = vi.fn();
    // A user exists, so the open first-run window is closed.
    const req = { path: '/catalog/prefetch/pack-debug', method: 'GET', headers: {}, query: {} };
    // Register a user through the real module so getUserCount() > 0.
    return import('../../server/lib/auth').then(async auth => {
      await auth.registerUser('packdebuguser', 'secret99');
      apiAuth(req as never, res as never, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.apiError).toHaveBeenCalledWith(401, 'AUTH_REQUIRED', expect.any(String));
    });
  });
});

describe('C3: reclassify is refused while an import holds the library', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use(apiEnvelope);
    app.use((req, _res, next) => {
      (req as unknown as { userRole: string }).userRole = 'admin';
      next();
    });
    app.use('/library', libraryRouter);
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return () => new Promise<void>(resolve => server.close(() => resolve()));
  });

  it('answers 409 while an import is running, and does not answer 409 when idle', async () => {
    const post = () => fetch(`${baseUrl}/library/objects/NoSuchObject/reclassify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetCatalogId: 'NGC1977' }),
    });

    expect(claimImportLock()).toBe(true);
    try {
      const busy = await post();
      expect(busy.status).toBe(409);
    } finally {
      releaseImportLock();
    }

    const idle = await post();
    expect(idle.status).not.toBe(409);
  });
});

describe('H4: a SeeStar object folder that cannot be listed says so', () => {
  it('returns an error message instead of a silent skip', async () => {
    const profile = createProfile({ name: 'Listing scope', kind: 'seestar', connectionType: 'smb', host: '192.0.2.1', autoImportEnabled: false } as never);
    const obj: ObjectToImport = { objectName: 'M31', subFolderName: null, dwarfSessionFolders: [], genericSessionFolders: [] };
    smbControl.fail = true;
    try {
      const listing = await listObjectImportFiles({
        profile,
        obj,
        objectName: 'M31',
        objectLayout: 'flat' as never,
        settings: {} as never,
        walker: { basePath: 'MyWorks' } as never,
        skips: {} as never,
      });
      expect(listing.files).toBeNull();
      expect('error' in listing && listing.error).toMatch(/MyWorks\/M31.*STATUS_NETWORK_NAME_DELETED/);
    } finally {
      smbControl.fail = false;
    }
  });
});
