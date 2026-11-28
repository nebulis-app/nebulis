import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { resolveUnder, safeCdnRelPath } from '../../server/lib/stellariumCdnPath.js';

describe('safeCdnRelPath', () => {
  it('keeps an ordinary mirror path and drops the query string', () => {
    expect(safeCdnRelPath('surveys/dss/Norder3/Dir0/Npix1.webp?v=2')).toBe('surveys/dss/Norder3/Dir0/Npix1.webp');
  });

  it.each([
    ['plain dot dot', '../../nebulis.db'],
    ['encoded dot dot', '%2e%2e/%2e%2e/nebulis.db'],
    ['encoded slash', '%2e%2e%2f%2e%2e%2fnebulis.db'],
    ['dot dot in the middle', 'a/../../b'],
    ['single dot', 'a/./b'],
    ['absolute', '/etc/passwd'],
    ['encoded absolute', '%2fetc%2fpasswd'],
    ['backslash', '..\\..\\nebulis.db'],
    ['encoded backslash', 'a%5cb'],
    ['NUL byte', 'a%00b'],
    ['control character', 'a%0ab'],
    ['empty segment', 'a//b'],
    ['empty', ''],
    ['bad escape', '%E0%A4%A'],
  ])('refuses %s', (_name, tail) => {
    expect(safeCdnRelPath(tail)).toBeNull();
  });
});

describe('resolveUnder', () => {
  const base = path.resolve('/tmp/cache/host');

  it('resolves a child path', () => {
    expect(resolveUnder(base, 'a/b.webp')).toBe(path.join(base, 'a', 'b.webp'));
  });

  it('refuses a path that leaves the folder or is the folder itself', () => {
    expect(resolveUnder(base, '../other/x')).toBeNull();
    expect(resolveUnder(base, '..')).toBeNull();
    expect(resolveUnder(base, '.')).toBeNull();
  });
});
