import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const copy = vi.hoisted(() => vi.fn());
vi.mock('../../server/lib/smb', async (orig) => ({ ...(await orig<typeof import('../../server/lib/smb')>()), smbCopyFileTo: copy }));
vi.mock('../../server/lib/smb.js', async (orig) => ({ ...(await orig<typeof import('../../server/lib/smb.js')>()), smbCopyFileTo: copy }));

import {
  writeFileIntoLibrary, isTransientTransportError, setTransportRetrySleepForTests, TRANSPORT_RETRY_DELAYS_MS,
} from '../../server/lib/library/importWrite';
import type { TelescopeProfile } from '../../server/lib/telescopes';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-importwrite-retry-'));
afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); setTransportRetrySleepForTests(null); });

const profile = { id: 'asiair', name: 'ASIAIR', kind: 'asiair', connectionType: 'smb', hostname: 'h', shareName: 's' } as unknown as TelescopeProfile;
const waits: number[] = [];
let objDir: string;

const lands = (bytes: string) => async (_src: string, dest: string) => { fs.writeFileSync(dest, bytes); };
const fails = (message: string) => async () => { throw new Error(message); };
const write = (name: string) => writeFileIntoLibrary(
  { source: `Autorun/Light/M 42/${name}`, destRel: name, expectedSize: 10, sourceKind: 'transport' },
  { profile, objectDir: objDir },
);

beforeEach(() => {
  copy.mockReset();
  waits.length = 0;
  setTransportRetrySleepForTests(async ms => { waits.push(ms); });
  objDir = fs.mkdtempSync(path.join(root, 'M42-'));
});

describe('isTransientTransportError', () => {
  it.each([
    'SMB connection failed: NT_STATUS_IO_TIMEOUT',
    'SMB connection failed: NT_STATUS_CONNECTION_RESET',
    'SMB connection failed: NT_STATUS_CONNECTION_DISCONNECTED',
    'SMB connection failed: Connection timed out',
    'read ECONNRESET',
    'connect ETIMEDOUT 10.0.0.1:21',
  ])('retries %s', m => expect(isTransientTransportError(new Error(m))).toBe(true));

  it.each([
    'SMB connection failed: NT_STATUS_LOGON_FAILURE',
    'SMB connection failed: NT_STATUS_OBJECT_NAME_NOT_FOUND',
    'SMB connection failed: NT_STATUS_BAD_NETWORK_NAME',
    'SMB connection failed: Authentication failed',
    'Size mismatch: expected 10, got 4 bytes',
    'ENOSPC: no space left on device',
  ])('does not retry %s', m => expect(isTransientTransportError(new Error(m))).toBe(false));
});

describe('writeFileIntoLibrary retries a transient failure (#179)', () => {
  it('lands the file when a retry gets through, and reports no error', async () => {
    copy.mockImplementationOnce(fails('SMB connection failed: NT_STATUS_IO_TIMEOUT')).mockImplementationOnce(lands('0123456789'));
    const out = await write('a.fit');
    expect(out).toMatchObject({ status: 'new', bytes: 10 });
    expect(copy).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([TRANSPORT_RETRY_DELAYS_MS[0]]);
    expect(fs.readFileSync(path.join(objDir, 'a.fit'), 'utf8')).toBe('0123456789');
  });

  it('gives up after its retries and leaves no temporary file', async () => {
    copy.mockImplementation(fails('SMB connection failed: NT_STATUS_IO_TIMEOUT'));
    const out = await write('a.fit');
    expect(out).toEqual({ status: 'error', reason: 'SMB connection failed: NT_STATUS_IO_TIMEOUT' });
    expect(copy).toHaveBeenCalledTimes(1 + TRANSPORT_RETRY_DELAYS_MS.length);
    expect(waits).toEqual([...TRANSPORT_RETRY_DELAYS_MS]);
    expect(fs.readdirSync(objDir)).toEqual([]);
  });

  it('does not retry a failure that would repeat', async () => {
    copy.mockImplementation(fails('SMB connection failed: NT_STATUS_LOGON_FAILURE'));
    const out = await write('a.fit');
    expect(out.status).toBe('error');
    expect(copy).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });

  it('stops waiting on a device that keeps failing, and starts again once a file gets through', async () => {
    copy.mockImplementation(fails('SMB connection failed: NT_STATUS_CONNECTION_RESET'));
    for (const n of ['1.fit', '2.fit', '3.fit']) await write(n);
    const tries = copy.mock.calls.length;
    expect(tries).toBe(3 * (1 + TRANSPORT_RETRY_DELAYS_MS.length));

    waits.length = 0;
    await write('4.fit');
    expect(copy.mock.calls.length - tries).toBe(1); // one try, no wait
    expect(waits).toEqual([]);

    copy.mockReset();
    copy.mockImplementationOnce(lands('0123456789'));
    expect((await write('5.fit')).status).toBe('new');
    copy.mockImplementationOnce(fails('SMB connection failed: NT_STATUS_IO_TIMEOUT')).mockImplementationOnce(lands('0123456789'));
    expect((await write('6.fit')).status).toBe('new');
    expect(waits).toEqual([TRANSPORT_RETRY_DELAYS_MS[0]]);
  });
});
