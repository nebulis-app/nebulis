import { describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { deleteSubFolders, scanSubFolders, type CopyCheck, type ShareIO } from '../../server/lib/seestar/subFrameCleanup.js';
import { localRemoveDir } from '../../server/lib/smb.local.js';
import type { SmbEntry } from '../../server/lib/smb.shared.js';

/** An in-memory share: folders map to their entries. Records every delete so a test can check the order. */
function fakeShare(tree: Record<string, SmbEntry[]>, fail: { file?: string } = {}) {
  const dirs = new Map(Object.entries(tree));
  const calls: string[] = [];
  const io: ShareIO = {
    basePath: 'MyWorks',
    list: async path => {
      const entries = dirs.get(path);
      if (!entries) throw new Error(`no such folder ${path}`);
      return entries.map(e => ({ ...e }));
    },
    remove: async path => {
      if (fail.file && path.endsWith(fail.file)) throw new Error('permission denied');
      calls.push(`rm ${path}`);
      const [dir, file] = [path.slice(0, path.lastIndexOf('/')), path.slice(path.lastIndexOf('/') + 1)];
      dirs.set(dir, (dirs.get(dir) ?? []).filter(e => e.name !== file));
    },
    removeDir: async path => {
      calls.push(`rmdir ${path}`);
      if ((dirs.get(path) ?? []).length > 0) throw new Error('not empty');
      dirs.delete(path);
      const base = 'MyWorks';
      dirs.set(base, (dirs.get(base) ?? []).filter(e => `${base}/${e.name}` !== path));
    },
  };
  return { io, calls, dirs };
}

/** Pretends every file named here is already in the library. */
const copiedNames = (...names: string[]): CopyCheck => files => new Set(files.filter(f => names.includes(f.name)).map(f => f.name));
const file = (name: string, size: number): SmbEntry => ({ name, type: 'file', size });
const dir = (name: string): SmbEntry => ({ name, type: 'dir' });

function share() {
  return fakeShare({
    MyWorks: [dir('M42'), dir('M42_sub'), dir('NGC 2403_sub'), dir('Samples'), file('notes.txt', 5)],
    'MyWorks/M42': [file('M42.jpg', 100)],
    'MyWorks/M42_sub': [file('a_sub.fit', 4_000_000), file('b_sub.fit', 4_000_000)],
    'MyWorks/NGC 2403_sub': [file('c_sub.fit', 9_000_000)],
    'MyWorks/Samples': [file('s.jpg', 1)],
  });
}

describe('scanSubFolders', () => {
  it('lists only the sub-frame folders, with their files and size, biggest first', async () => {
    const { io } = share();
    expect(await scanSubFolders(io, copiedNames('a_sub.fit', 'b_sub.fit', 'c_sub.fit'))).toEqual({
      folders: [
        { name: 'NGC 2403_sub', files: 1, bytes: 9_000_000, hasFolders: false, copied: 1, notCopied: 0, notCopiedBytes: 0 },
        { name: 'M42_sub', files: 2, bytes: 8_000_000, hasFolders: false, copied: 2, notCopied: 0, notCopiedBytes: 0 },
      ],
      totalBytes: 17_000_000,
    });
  });
});

describe('scanSubFolders: what is not in the library', () => {
  it('counts the files that have no copy in each folder and their size', async () => {
    const { io } = share();
    const scan = await scanSubFolders(io, copiedNames('a_sub.fit'));
    const m42 = scan.folders.find(f => f.name === 'M42_sub');
    expect(m42).toMatchObject({ copied: 1, notCopied: 1, notCopiedBytes: 4_000_000 });
    expect(scan.folders.find(f => f.name === 'NGC 2403_sub')).toMatchObject({ copied: 0, notCopied: 1, notCopiedBytes: 9_000_000 });
  });

  it('still deletes a folder whose files are not in the library: the scan warns, it never blocks', async () => {
    const { io, calls } = share();
    const scan = await scanSubFolders(io, copiedNames());
    expect(scan.folders.every(f => f.notCopied === f.files)).toBe(true);
    const results = await deleteSubFolders(io, ['M42_sub'], copiedNames('a_sub.fit'));
    expect(results).toEqual([{ name: 'M42_sub', files: 2, bytesFreed: 8_000_000, uncopied: 1, error: null }]);
    expect(calls).toEqual(['rm MyWorks/M42_sub/a_sub.fit', 'rm MyWorks/M42_sub/b_sub.fit', 'rmdir MyWorks/M42_sub']);
  });
});

describe('deleteSubFolders', () => {
  it('removes each file and then the empty folder, and reports what it freed', async () => {
    const { io, calls } = share();
    const results = await deleteSubFolders(io, ['M42_sub']);
    expect(results).toEqual([{ name: 'M42_sub', files: 2, bytesFreed: 8_000_000, uncopied: 0, error: null }]);
    expect(calls).toEqual(['rm MyWorks/M42_sub/a_sub.fit', 'rm MyWorks/M42_sub/b_sub.fit', 'rmdir MyWorks/M42_sub']);
  });

  it('never deletes a folder that is not a sub-frame folder on the share right now, nor builds a path from a name', async () => {
    const { io, calls } = share();
    const results = await deleteSubFolders(io, ['M42', 'Samples', '../M42_sub', 'M42_sub/..', 'Gone_sub', '', '.']);
    expect(results.map(r => r.error)).toEqual(Array(7).fill('not-found'));
    expect(calls).toEqual([]);
  });

  it('leaves a sub-frame folder that holds another folder alone', async () => {
    const { io, calls } = fakeShare({
      MyWorks: [dir('Odd_sub')],
      'MyWorks/Odd_sub': [file('x_sub.fit', 10), dir('nested')],
    });
    expect(await deleteSubFolders(io, ['Odd_sub'])).toEqual([{ name: 'Odd_sub', files: 0, bytesFreed: 0, uncopied: 0, error: 'has-folders' }]);
    expect(calls).toEqual([]);
  });

  it('stops a folder at the first failure, keeps what was already deleted, and carries on with the next folder', async () => {
    const { io, calls } = fakeShare({
      MyWorks: [dir('A_sub'), dir('B_sub')],
      'MyWorks/A_sub': [file('1_sub.fit', 5), file('2_sub.fit', 5), file('3_sub.fit', 5)],
      'MyWorks/B_sub': [file('9_sub.fit', 7)],
    }, { file: '2_sub.fit' });
    const results = await deleteSubFolders(io, ['A_sub', 'B_sub']);
    expect(results[0]).toEqual({ name: 'A_sub', files: 1, bytesFreed: 5, uncopied: 0, error: 'permission denied' });
    expect(results[1]).toEqual({ name: 'B_sub', files: 1, bytesFreed: 7, uncopied: 0, error: null });
    expect(calls).not.toContain('rmdir MyWorks/A_sub');
    expect(calls).toContain('rmdir MyWorks/B_sub');
  });

  it('deletes a folder named twice once', async () => {
    const { io } = share();
    const results = await deleteSubFolders(io, ['M42_sub', 'M42_sub']);
    expect(results).toHaveLength(1);
  });
});

describe('localRemoveDir', () => {
  it('removes an empty folder and refuses one that still holds a file', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-rmdir-'));
    try {
      fs.mkdirSync(path.join(root, 'Empty_sub'));
      fs.mkdirSync(path.join(root, 'Full_sub'));
      fs.writeFileSync(path.join(root, 'Full_sub', 'a_sub.fit'), 'x');
      const profile = { connectionType: 'local', localPath: root, kind: 'seestar-s50' } as never;
      await localRemoveDir('Empty_sub', profile);
      expect(fs.existsSync(path.join(root, 'Empty_sub'))).toBe(false);
      await expect(localRemoveDir('Full_sub', profile)).rejects.toThrow();
      expect(fs.existsSync(path.join(root, 'Full_sub', 'a_sub.fit'))).toBe(true);
      await localRemoveDir('Empty_sub', profile); // already gone is fine
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
