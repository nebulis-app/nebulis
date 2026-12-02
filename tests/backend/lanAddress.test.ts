import { describe, expect, it } from 'vitest';
import { getAdvertisedHost, getAdvertisedPort } from '../../server/lib/lanAddress';

describe('getAdvertisedPort', () => {
  it('uses the listen port when PUBLISHED_PORT is unset', () => {
    expect(getAdvertisedPort(8080, {})).toBe(8080);
  });

  it('uses PUBLISHED_PORT for a remapped Docker host port', () => {
    expect(getAdvertisedPort(8080, { PUBLISHED_PORT: '9090' })).toBe(9090);
    expect(getAdvertisedPort(8080, { PUBLISHED_PORT: ' 9090 ' })).toBe(9090);
  });

  it('uses the port learned from a visit, and PUBLISHED_PORT over it', () => {
    expect(getAdvertisedPort(8080, {}, 8095)).toBe(8095);
    expect(getAdvertisedPort(8080, { PUBLISHED_PORT: '9090' }, 8095)).toBe(9090);
    expect(getAdvertisedPort(8080, { PUBLISHED_PORT: 'abc' }, 8095)).toBe(8095);
  });

  it('ignores a value that is not a valid port', () => {
    for (const bad of ['', 'abc', '0', '70000', '80.5', '-1']) {
      expect(getAdvertisedPort(8080, { PUBLISHED_PORT: bad })).toBe(8080);
    }
  });
});

describe('getAdvertisedHost', () => {
  it('always prefers ADVERTISED_HOST', () => {
    expect(getAdvertisedHost({ ADVERTISED_HOST: '192.168.1.50' }, true)).toBe('192.168.1.50');
    expect(getAdvertisedHost({ ADVERTISED_HOST: '192.168.1.50' }, false)).toBe('192.168.1.50');
  });

  it('names no host inside a container, never the bridge address', () => {
    expect(getAdvertisedHost({}, true)).toBeNull();
    expect(getAdvertisedHost({ ADVERTISED_HOST: '  ' }, true)).toBeNull();
  });
});
