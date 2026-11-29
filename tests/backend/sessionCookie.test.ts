import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { sessionToken } from '../../server/lib/sessionCookie';

const withCookie = (cookie?: string) => ({ headers: cookie === undefined ? {} : { cookie } }) as Request;

describe('the web session cookie', () => {
  it('finds the session among other cookies', () => {
    expect(sessionToken(withCookie('a=1; nebulis_session=abc.def; b=2'))).toBe('abc.def');
  });

  it('returns null when it is absent or empty', () => {
    expect(sessionToken(withCookie())).toBeNull();
    expect(sessionToken(withCookie('a=1; b=2'))).toBeNull();
    expect(sessionToken(withCookie('nebulis_session='))).toBeNull();
  });

  it('decodes a value that needed encoding', () => {
    expect(sessionToken(withCookie('nebulis_session=a%2Eb'))).toBe('a.b');
  });
});
