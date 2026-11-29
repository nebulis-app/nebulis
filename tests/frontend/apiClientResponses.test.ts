import { describe, it, expect, afterEach, vi } from 'vitest';
import { fetchJSON, ApiRequestError } from '../../src/lib/api/client';

// H6 (full code review, 2026-11-22): a non-JSON answer is an ApiRequestError, and an error
// with an empty statusText (HTTP/2) still says something.
afterEach(() => vi.unstubAllGlobals());

function stubFetch(response: Response): void {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
}

describe('fetchJSON responses', () => {
  it('turns a 200 with an HTML body into an ApiRequestError, not a SyntaxError', async () => {
    stubFetch(new Response('<html>captive portal</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }));
    const err = await fetchJSON('/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect((err as ApiRequestError).message).toMatch(/unexpected response/i);
  });

  it('never shows a blank message when the status text is empty', async () => {
    stubFetch(new Response('not json', { status: 502, statusText: '' }));
    const err = await fetchJSON('/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect((err as ApiRequestError).message).toBe('HTTP 502');
  });

  it('still unwraps the envelope', async () => {
    stubFetch(new Response(JSON.stringify({ ok: true, data: { a: 1 } }), { status: 200 }));
    await expect(fetchJSON('/x')).resolves.toEqual({ a: 1 });
  });
});
