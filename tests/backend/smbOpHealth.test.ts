import net from 'net';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  recordSmbOpResult,
  recordListingFailure,
  getSmbOpHealth,
  opFailureStands,
  invalidateSmbReachability,
} from '../../server/lib/smbReachability';

describe('SMB real-operation health', () => {
  beforeEach(() => {
    invalidateSmbReachability(); // clear all hosts between tests
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns undefined for a host with no recorded op', () => {
    expect(getSmbOpHealth('10.0.0.1')).toBeUndefined();
  });

  it('records a failure with its reason', () => {
    recordSmbOpResult('10.0.0.1', false, 'SMB connection failed: Connection failed');
    const health = getSmbOpHealth('10.0.0.1');
    expect(health?.ok).toBe(false);
    expect(health?.error).toBe('SMB connection failed: Connection failed');
  });

  it('records a success and clears any prior error', () => {
    recordSmbOpResult('10.0.0.1', false, 'boom');
    recordSmbOpResult('10.0.0.1', true);
    const health = getSmbOpHealth('10.0.0.1');
    expect(health?.ok).toBe(true);
    expect(health?.error).toBeUndefined();
  });

  it('keeps hosts independent', () => {
    recordSmbOpResult('10.0.0.1', false, 'boom');
    recordSmbOpResult('10.0.0.2', true);
    expect(getSmbOpHealth('10.0.0.1')?.ok).toBe(false);
    expect(getSmbOpHealth('10.0.0.2')?.ok).toBe(true);
  });

  it('ignores an empty/undefined host', () => {
    recordSmbOpResult('', false, 'boom');
    recordSmbOpResult(undefined, false, 'boom');
    expect(getSmbOpHealth('')).toBeUndefined();
  });

  it('invalidation drops recorded health for a host', () => {
    recordSmbOpResult('10.0.0.1', false, 'boom');
    invalidateSmbReachability('10.0.0.1');
    expect(getSmbOpHealth('10.0.0.1')).toBeUndefined();
  });

  it('stamps checkedAt so callers can age out stale failures', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T20:00:00Z'));
    recordSmbOpResult('10.0.0.1', false, 'boom');
    expect(getSmbOpHealth('10.0.0.1')?.checkedAt).toBe(Date.parse('2026-06-15T20:00:00Z'));
  });
});

describe('how long a failed operation keeps a telescope offline', () => {
  const T0 = Date.parse('2026-06-15T20:00:00Z');
  const MIN = 60_000;
  beforeEach(() => {
    invalidateSmbReachability();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
  });
  afterEach(() => { vi.useRealTimers(); });

  it('ends as soon as a telescope that was gone answers again', () => {
    recordSmbOpResult('10.0.0.1', false, 'not reachable', true);
    vi.setSystemTime(T0 + 30_000);
    expect(opFailureStands('10.0.0.1', T0 - 1_000)).toBe(true); // that answer is older than the failure
    expect(opFailureStands('10.0.0.1', null)).toBe(true);
    expect(opFailureStands('10.0.0.1', T0 + 20_000)).toBe(false);
  });

  it('stands for five minutes when the telescope answers but its files cannot be read', () => {
    recordSmbOpResult('10.0.0.1', false, 'NT_STATUS_LOGON_FAILURE');
    vi.setSystemTime(T0 + 4 * MIN);
    expect(opFailureStands('10.0.0.1', T0 + 4 * MIN)).toBe(true);
    vi.setSystemTime(T0 + 5 * MIN + 1);
    expect(opFailureStands('10.0.0.1', T0 + 5 * MIN)).toBe(false);
  });

  it('does not stand without a failure, or after a success', () => {
    expect(opFailureStands('10.0.0.1', null)).toBe(false);
    recordSmbOpResult('10.0.0.1', false, 'boom', true);
    recordSmbOpResult('10.0.0.1', true);
    expect(opFailureStands('10.0.0.1', null)).toBe(false);
  });

  it('a failed listing looks whether the telescope still answers', async () => {
    const server = net.createServer(socket => socket.destroy());
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const port = (server.address() as net.AddressInfo).port;

    await recordListingFailure('scope', 'access denied', '127.0.0.1', port);
    expect(getSmbOpHealth('scope')).toMatchObject({ ok: false, gone: false, error: 'access denied' });

    await new Promise(done => server.close(done));
    await recordListingFailure('scope', 'connection reset', '127.0.0.1', port);
    expect(getSmbOpHealth('scope')).toMatchObject({ ok: false, gone: true });
  });
});
