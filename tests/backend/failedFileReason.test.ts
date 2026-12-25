import { describe, it, expect } from 'vitest';
import { recordFailedFile, type ImportStatus } from '../../server/lib/library/importTypes';

// Import status and history are readable by any signed-in user, so a reason must never carry a server path.
function recorded(raw: string) {
  const status = {} as ImportStatus;
  recordFailedFile(status, 'M 31/a.jpg', raw);
  return status.failedFiles![0];
}

describe('failed file reasons', () => {
  it.each([
    ["EACCES: permission denied, open '/Users/sam/My Pictures/M 31/a.jpg'", 'permission'],
    ["EPERM: operation not permitted, copyfile '/srv/a' -> '/srv/b'", 'permission'],
    ["ENOENT: no such file or directory, open 'C:\\Users\\sam\\a.jpg'", 'missing'],
    ["ENOSPC: no space left on device, write", 'diskFull'],
    ["EIO: i/o error, read", 'readError'],
  ])('names the cause of %s without the path', (raw, code) => {
    const failed = recorded(raw);
    expect(failed.code).toBe(code);
    expect(failed.reason).not.toMatch(/[\\/]|sam/);
  });

  it.each([
    'Refusing to write outside object directory: ../../etc/passwd',
    'Command failed: smbclient //10.0.0.5/EMMC -U admin%secret -c "get a.fit"',
    'NT_STATUS_ACCESS_DENIED opening remote file \\MyWorks\\M 31\\a.fit',
    "can't open '/Users/sam/x.jpg'",
    'bad read\n    at copy (/app/server/x.js:1:2)',
  ])('cuts the path out of %s', raw => {
    const failed = recorded(raw);
    expect(failed.code).toBeUndefined();
    expect(failed.reason).not.toMatch(/[\\/]|sam|secret|MyWorks/);
    expect(failed.reason.length).toBeGreaterThan(0);
  });

  it('keeps a plain reason and caps a long one', () => {
    expect(recorded('Size mismatch: expected 10, got 5').reason).toBe('Size mismatch: expected 10, got 5');
    expect(recorded('x'.repeat(1000)).reason.length).toBeLessThanOrEqual(160);
  });
});
