import { describe, it, expect, vi, afterEach, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// macOS and Windows reach a share as a path the OS already exposes (a mount, a UNC path). They used to
// read each file whole into a Buffer: a memory spike for a big video, and Node refuses past 2 GiB.

// Stand-ins for the three backends, so the dispatcher can be checked on any platform.
const backends = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('../../server/lib/smb.mac', () => ({
  smbCopyFileTo: async () => { backends.calls.push('mac'); },
}));
vi.mock('../../server/lib/smb.win', () => ({
  smbCopyFileTo: async () => { backends.calls.push('win'); },
}));
vi.mock('../../server/lib/smb.posix', () => ({
  smbCopyFileTo: async () => { backends.calls.push('posix'); },
}));
vi.mock('../../server/lib/smbReachability', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/smbReachability')>();
  return { ...actual, ensureSmbReachable: async () => undefined, recordSmbOpResult: () => undefined };
});

import { copyMountedFile, readFilePrefix } from '../../server/lib/smb.shared';
import { smbCopyFileTo } from '../../server/lib/smb';

let dir: string;
beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smb-mounted-')); });
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });
afterEach(() => { vi.restoreAllMocks(); });

describe('copyMountedFile', () => {
  it('copies the bytes exactly', async () => {
    const src = path.join(dir, 'src.fit');
    const bytes = Buffer.from(Array.from({ length: 70_000 }, (_, i) => i % 251));
    fs.writeFileSync(src, bytes);
    const dest = path.join(dir, 'dest.fit');
    await copyMountedFile(src, dest);
    expect(fs.readFileSync(dest).equals(bytes)).toBe(true);
  });

  it('never reads the file into memory', async () => {
    const src = path.join(dir, 'big.bin');
    fs.writeFileSync(src, 'x'.repeat(1000));
    const readFile = vi.spyOn(fs.promises, 'readFile');
    await copyMountedFile(src, path.join(dir, 'big-copy.bin'));
    expect(readFile).not.toHaveBeenCalled();
  });

  it('removes a partial destination when the copy fails', async () => {
    const src = path.join(dir, 'src2.fit');
    fs.writeFileSync(src, 'data');
    const dest = path.join(dir, 'partial.fit');
    vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (_from, to) => {
      fs.writeFileSync(String(to), 'half'); // the copy got partway
      throw new Error('connection dropped');
    });
    await expect(copyMountedFile(src, dest)).rejects.toThrow(/connection dropped/);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('reports a missing source and leaves nothing behind', async () => {
    const dest = path.join(dir, 'never.fit');
    await expect(copyMountedFile(path.join(dir, 'missing.fit'), dest)).rejects.toThrow(/ENOENT/);
    expect(fs.existsSync(dest)).toBe(false);
  });
});

describe('readFilePrefix', () => {
  it('returns only the first bytes of a larger file, without reading all of it', async () => {
    const src = path.join(dir, 'stack.fits');
    fs.writeFileSync(src, Buffer.concat([Buffer.from('SIMPLE  ='), Buffer.alloc(200_000, 7)]));
    const readFile = vi.spyOn(fs.promises, 'readFile');
    const head = await readFilePrefix(src, 9);
    expect(head.toString()).toBe('SIMPLE  =');
    expect(readFile).not.toHaveBeenCalled();
  });

  it('returns the whole file when it is shorter than the limit', async () => {
    const src = path.join(dir, 'tiny.json');
    fs.writeFileSync(src, '{"a":1}');
    expect((await readFilePrefix(src, 65536)).toString()).toBe('{"a":1}');
  });
});

describe('smbCopyFileTo on a network share', () => {
  it('goes to the active backend instead of refusing on macOS and Windows', async () => {
    backends.calls = [];
    const active = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'posix';
    await smbCopyFileTo('MyWorks/M42/video.mp4', path.join(dir, 'video.mp4'), { hostname: 'seestar.test', shareName: 'EMMC Images', connectionType: 'smb' }, 5);
    expect(backends.calls).toEqual([active]);
  });
});
