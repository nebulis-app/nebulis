import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { smbCopyFileTo, smbGetTimeoutMs } from '../../server/lib/smb.posix';

/**
 * B5 from the 2026-11-12 critical review. `smbGetFile` pulled every file into a temp folder, read it back into a Buffer
 * (Node refuses past 2 GiB) and wrote it a second time, under a fixed 5 minute cap. A file over 2 GiB, or one that took longer than
 * 5 minutes, never arrived, and every scheduled sync retried it.
 *
 * Runs the real `execFile` against a fake `smbclient` on PATH that honors `get "<remote>" "<local>"` by creating a sparse file of
 * the size in FAKE_SMB_BYTES, so the bytes never exist in memory or take disk.
 */
const PROFILE = { hostname: '10.0.0.5', shareName: 'EMMC Images' };
const THREE_GIB = 3 * 1024 ** 3;

let fakeBinDir = '';
let workDir = '';
let originalPath: string | undefined;

beforeAll(() => {
  fakeBinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-fake-smbclient-get-'));
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-smb-get-'));
  const script = path.join(fakeBinDir, 'smbclient');
  fs.writeFileSync(
    script,
    `#!/bin/sh\n` +
      `cmd="$4"\n` +
      `dest=$(printf '%s' "$cmd" | sed -n 's/.*get "[^"]*" "\\([^"]*\\)".*/\\1/p')\n` +
      `[ -n "$FAKE_SMB_FAIL" ] && { printf 'partial' > "$dest"; echo NT_STATUS_IO_TIMEOUT >&2; exit 1; }\n` +
      `truncate -s "$FAKE_SMB_BYTES" "$dest"\n`,
    'utf8',
  );
  fs.chmodSync(script, 0o755);
  originalPath = process.env.PATH;
  process.env.PATH = `${fakeBinDir}${path.delimiter}${originalPath ?? ''}`;
});

afterAll(() => {
  process.env.PATH = originalPath;
  delete process.env.FAKE_SMB_BYTES;
  delete process.env.FAKE_SMB_FAIL;
  fs.rmSync(fakeBinDir, { recursive: true, force: true });
  fs.rmSync(workDir, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('smbCopyFileTo (smbclient get straight to the destination)', () => {
  it('lands a file over 2 GiB, which the buffered path cannot read back', async () => {
    process.env.FAKE_SMB_BYTES = String(THREE_GIB);
    delete process.env.FAKE_SMB_FAIL;
    const dest = path.join(workDir, 'big_video.mp4.tmp');
    await smbCopyFileTo('MyWorks/M42/big_video.mp4', dest, PROFILE, THREE_GIB);
    expect(fs.statSync(dest).size).toBe(THREE_GIB);
  });

  it('removes the partial file when the transfer fails', async () => {
    process.env.FAKE_SMB_FAIL = '1';
    const dest = path.join(workDir, 'cut_short.fit.tmp');
    await expect(smbCopyFileTo('MyWorks/M42/cut_short.fit', dest, PROFILE, 1000)).rejects.toThrow(/SMB connection failed/);
    expect(fs.existsSync(dest)).toBe(false);
    delete process.env.FAKE_SMB_FAIL;
  });

  it('refuses a destination with quote or separator characters, since it goes inside the smbclient command', async () => {
    await expect(smbCopyFileTo('MyWorks/M42/a.fit', path.join(workDir, 'x";rm -rf'), PROFILE)).rejects.toThrow(/Invalid characters/);
  });
});

describe('smbGetTimeoutMs', () => {
  it('scales with the file size but never drops under the old 5 minutes', () => {
    expect(smbGetTimeoutMs(10_000_000)).toBe(300_000); // 10 MB: floor wins
    expect(smbGetTimeoutMs(1_500_000_000)).toBe(1_500_000); // 1.5 GB at 1 MB/s: 25 min, where 5 min used to kill it
  });

  it('allows a long pull when the size is unknown, and caps at six hours', () => {
    expect(smbGetTimeoutMs(undefined)).toBe(30 * 60_000);
    expect(smbGetTimeoutMs(0)).toBe(30 * 60_000);
    expect(smbGetTimeoutMs(500_000_000_000)).toBe(6 * 60 * 60_000);
  });
});
