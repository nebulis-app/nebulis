import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tightenDataPermissions } from '../../server/lib/dataPermissions.js';

let dir: string;
const mode = (f: string) => fs.statSync(path.join(dir, f)).mode & 0o777;

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-perm-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe.skipIf(process.platform === 'win32')('tightenDataPermissions', () => {
  it('restricts the secret, key, database, its sidecars and backup snapshots to the owner', () => {
    fs.mkdirSync(path.join(dir, 'backups'));
    for (const f of ['.jwt-secret', '.data-key', 'nebulis.db', 'nebulis.db-wal', 'nebulis.db-shm', 'backups/pre-upgrade.db']) {
      fs.writeFileSync(path.join(dir, f), 'x');
      fs.chmodSync(path.join(dir, f), 0o644);
    }

    const changed = tightenDataPermissions(dir);

    expect(changed).toHaveLength(6);
    for (const f of ['.jwt-secret', '.data-key', 'nebulis.db', 'nebulis.db-wal', 'nebulis.db-shm', 'backups/pre-upgrade.db']) {
      expect(mode(f)).toBe(0o600);
    }
  });

  it('leaves a file that is already private, a missing file and unrelated files alone', () => {
    fs.writeFileSync(path.join(dir, '.jwt-secret'), 'x');
    fs.chmodSync(path.join(dir, '.jwt-secret'), 0o600);
    fs.writeFileSync(path.join(dir, 'tle-catalog.json'), 'x');
    fs.chmodSync(path.join(dir, 'tle-catalog.json'), 0o644);

    expect(tightenDataPermissions(dir)).toEqual([]);
    expect(mode('tle-catalog.json')).toBe(0o644);
  });

  it('does nothing on Windows', () => {
    fs.writeFileSync(path.join(dir, '.jwt-secret'), 'x');
    fs.chmodSync(path.join(dir, '.jwt-secret'), 0o644);
    expect(tightenDataPermissions(dir, 'win32')).toEqual([]);
    expect(mode('.jwt-secret')).toBe(0o644);
  });
});
