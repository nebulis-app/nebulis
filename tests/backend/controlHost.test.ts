import { afterEach, describe, expect, it } from 'vitest';
import { controlHostRefusal, isPrivateControlHost } from '../../server/lib/seestar/controlHost.js';

describe('control addresses', () => {
  const old = process.env.NEBULIS_ALLOW_REMOTE_CONTROL;
  afterEach(() => { if (old === undefined) delete process.env.NEBULIS_ALLOW_REMOTE_CONTROL; else process.env.NEBULIS_ALLOW_REMOTE_CONTROL = old; });

  it('accepts the addresses a home telescope actually uses', () => {
    for (const host of ['192.168.1.50', '10.0.0.21', '172.20.4.9', '127.0.0.1', '169.254.10.2', '100.64.1.2', 'seestar.local', 'Seestar-S50', '::1', 'fe80::1', 'fd00::5']) {
      expect(isPrivateControlHost(host), host).toBe(true);
    }
  });

  it('refuses a public address, with an explicit escape hatch', () => {
    expect(isPrivateControlHost('8.8.8.8')).toBe(false);
    expect(isPrivateControlHost('2606:4700:4700::1111')).toBe(false);
    expect(controlHostRefusal('8.8.8.8')).toContain('public address');
    process.env.NEBULIS_ALLOW_REMOTE_CONTROL = '1';
    expect(controlHostRefusal('8.8.8.8')).toBeNull();
  });
});
