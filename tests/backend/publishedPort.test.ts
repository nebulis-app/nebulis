import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const own = new Set(['172.17.0.2', '127.0.0.1', '::1']);

describe('publishedPortFromRequest', () => {
  let publishedPortFromRequest: typeof import('../../server/lib/publishedPort').publishedPortFromRequest;
  beforeEach(async () => {
    ({ publishedPortFromRequest } = await import('../../server/lib/publishedPort'));
  });

  it('takes the port of a LAN visit through the host mapping', () => {
    expect(publishedPortFromRequest('192.168.1.12:8095', '172.17.0.1', own)).toBe(8095);
    expect(publishedPortFromRequest('nas.local:8095', '172.17.0.1', own)).toBe(8095);
    expect(publishedPortFromRequest('localhost:8095', '192.168.65.1', own)).toBe(8095);
  });

  it('ignores the healthcheck and anything addressed to the container itself', () => {
    expect(publishedPortFromRequest('127.0.0.1:8080', '127.0.0.1', own)).toBeNull();
    expect(publishedPortFromRequest('localhost:8080', '::ffff:127.0.0.1', own)).toBeNull();
    expect(publishedPortFromRequest('172.17.0.2:8080', '172.17.0.9', own)).toBeNull();
  });

  it('ignores a reverse proxy on a domain name or with no port', () => {
    expect(publishedPortFromRequest('nebulis.example.com', '172.17.0.1', own)).toBeNull();
    expect(publishedPortFromRequest('nebulis.example.com:8443', '172.17.0.1', own)).toBeNull();
    expect(publishedPortFromRequest('192.168.1.12', '172.17.0.1', own)).toBeNull();
    expect(publishedPortFromRequest(undefined, '172.17.0.1', own)).toBeNull();
  });
});

describe('notePublishedPort', () => {
  let dataDir: string;
  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'published-port-'));
    vi.resetModules();
    vi.doMock('../../server/lib/paths.js', () => ({ DATA_DIR: dataDir }));
  });
  afterEach(() => {
    vi.doUnmock('../../server/lib/paths.js');
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('learns only from a signed-in admin, never an anonymous or viewer request', async () => {
    const { learnPublishedPort, getLearnedPublishedPort } = await import('../../server/lib/publishedPort');
    const visit = (userRole: 'admin' | 'viewer' | undefined, host: string) => {
      const next = vi.fn();
      learnPublishedPort({ userRole, headers: { host }, socket: { remoteAddress: '172.17.0.1' } } as never, {} as never, next);
      expect(next).toHaveBeenCalledOnce();
    };
    visit(undefined, '192.168.1.12:1111');
    visit('viewer', '192.168.1.12:2222');
    expect(getLearnedPublishedPort()).toBeNull();
    visit('admin', '192.168.1.12:8095');
    expect(getLearnedPublishedPort()).toBe(8095);
    visit(undefined, '192.168.1.12:3333');
    expect(getLearnedPublishedPort()).toBe(8095);
  });

  it('remembers the visited port across a restart', async () => {
    const first = await import('../../server/lib/publishedPort');
    expect(first.getLearnedPublishedPort()).toBeNull();
    first.notePublishedPort('192.168.1.12:8095', '172.17.0.1');
    expect(first.getLearnedPublishedPort()).toBe(8095);
    first.notePublishedPort('127.0.0.1:8080', '127.0.0.1');
    expect(first.getLearnedPublishedPort()).toBe(8095);

    vi.resetModules();
    const afterRestart = await import('../../server/lib/publishedPort');
    expect(afterRestart.getLearnedPublishedPort()).toBe(8095);
  });
});
