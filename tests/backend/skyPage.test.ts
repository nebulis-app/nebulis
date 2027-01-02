import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { skyPageHeaders } from '../../server/lib/skyPage';

const req = { protocol: 'http', get: () => '192.168.1.5:3002' } as unknown as Request;
const headers = skyPageHeaders(req);

describe('the sandboxed sky page headers', () => {
  it('lets the opaque-origin frame load its own assets', () => {
    expect(headers['Access-Control-Allow-Origin']).toBe('*');
    expect(headers['Cross-Origin-Resource-Policy']).toBe('cross-origin');
  });

  it('names the app origin instead of self, which no longer matches an opaque frame', () => {
    const csp = headers['Content-Security-Policy'];
    expect(csp).toContain('script-src http://192.168.1.5:3002');
    expect(csp).toContain('connect-src http://192.168.1.5:3002');
    expect(csp).not.toContain("script-src 'self'");
    // No same-origin access to the app, and no framing by anyone else.
    expect(csp).not.toContain('allow-same-origin');
  });

  it('isolates the page by itself, for when its address is opened straight in a tab', () => {
    expect(headers['Content-Security-Policy'].split('; ')).toContain('sandbox allow-scripts');
  });
});
