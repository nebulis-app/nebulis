// A go to that failed (no plate solve) leaves the mount reporting a position it never confirmed. The page must not call that "on target".
import { describe, it, expect, beforeEach } from 'vitest';
import { aimUnconfirmed, resetAimCheck, type AimAttempt } from '../../server/lib/seestar/aimCheck';

const M42 = { raDeg: 83.82, decDeg: -5.39 };
const failed = (endedAtMs: number): AimAttempt => ({ failed: true, endedAtMs });
const ok = (endedAtMs: number): AimAttempt => ({ failed: false, endedAtMs });

beforeEach(resetAimCheck);

describe('aimUnconfirmed', () => {
  it('is set after a failed go to, while the mount stays where it was', () => {
    expect(aimUnconfirmed('a', [failed(1000)], M42)).toBe(true);
    expect(aimUnconfirmed('a', [failed(1000)], { raDeg: 83.83, decDeg: -5.39 })).toBe(true);
  });

  it('clears once the mount has moved, and stays clear if it comes back', () => {
    aimUnconfirmed('a', [failed(1000)], M42);
    expect(aimUnconfirmed('a', [failed(1000)], { raDeg: 10.68, decDeg: 41.27 })).toBe(false);
    expect(aimUnconfirmed('a', [failed(1000)], M42)).toBe(false);
  });

  it('follows the latest attempt only', () => {
    expect(aimUnconfirmed('a', [failed(1000), ok(2000)], M42)).toBe(false);
    expect(aimUnconfirmed('a', [ok(2000), failed(3000)], M42)).toBe(true);
  });

  it('says nothing without an attempt or a position', () => {
    expect(aimUnconfirmed('a', [], M42)).toBe(false);
    expect(aimUnconfirmed('a', [failed(1000)], null)).toBe(false);
  });
});
