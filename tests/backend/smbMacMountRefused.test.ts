/**
 * What the Mac backend does when a share of the same name is mounted from a host that cannot be looked up. It has to try the
 * mount: macOS accepts it for a different telescope, and answers "File exists" for the same one.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const os_ = vi.hoisted(() => ({ table: '', mount: null as ((dir: string) => Error | null) | null }));

vi.mock('dns', () => {
  const promises = { lookup: async () => { throw new Error('ENOTFOUND'); } };
  return { default: { promises }, promises };
});
vi.mock('child_process', () => {
  const execFile = (cmd: string, args: string[], _opts: unknown, done: (e: Error | null, out?: unknown) => void) => {
    if (cmd === 'mount') return done(null, { stdout: os_.table, stderr: '' });
    if (cmd === 'mount_smbfs') return done(os_.mount?.(args[1]) ?? null, { stdout: '', stderr: '' });
    return done(null, { stdout: '', stderr: '' });
  };
  const execFileSync = () => '';
  return { default: { execFile, execFileSync }, execFile, execFileSync };
});

import { smbListDir } from '../../server/lib/smb.mac';

const profile = (hostname: string) => ({ hostname, shareName: 'EMMC Images', username: 'guest', password: '' });
const names = async (hostname: string) => (await smbListDir('', profile(hostname))).map(e => e.name);

let other: string;
const made: string[] = [];
beforeEach(() => {
  other = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-test-mounted-'));
  made.push(other);
  fs.mkdirSync(path.join(other, 'already-mounted'));
  os_.table = `//guest:@seestar.local/EMMC%20Images on ${other} (smbfs, nodev, nosuid, mounted by test)`;
});
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('a share of the same name is mounted from a host that cannot be looked up', () => {
  it('mounts its own when macOS allows it, because that is a different telescope', async () => {
    os_.mount = dir => { made.push(dir); fs.mkdirSync(path.join(dir, 'own-files')); return null; };
    expect(await names('192.0.2.10')).toEqual(['own-files']);
  });

  it('reuses the mounted one when macOS says it is already mounted', async () => {
    os_.mount = () => new Error('mount_smbfs: mount error: File exists');
    expect(await names('192.0.2.11')).toEqual(['already-mounted']);
  });

  it('reports any other failure instead of reusing the mounted one', async () => {
    os_.mount = () => new Error('mount_smbfs: server connection failed: Connection refused');
    await expect(names('192.0.2.12')).rejects.toThrow('Connection refused');
  });
});
