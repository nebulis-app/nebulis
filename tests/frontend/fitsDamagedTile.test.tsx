/**
 * A FITS tile for a damaged file says so in two words, never prints the HTTP error, and does not ask again when it
 * is shown again.
 */
// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { FitsThumbnail } from '../../src/components/FitsThumbnail';

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage('en');
});
afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

describe('a damaged FITS tile', () => {
  it('shows a short message and fetches once', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('', { status: 422, statusText: 'Unprocessable Entity' }));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private seen: (e: { isIntersecting: boolean }[]) => void) {}
      observe() { this.seen([{ isIntersecting: true }]); }
      disconnect() {}
    });
    const client = new QueryClient();

    /** Shows the tile, lets its server render fail, and returns what it says once the frame has been tried. */
    async function show(): Promise<string> {
      const host = document.body.appendChild(document.createElement('div'));
      const root = createRoot(host);
      act(() => {
        root.render(
          <QueryClientProvider client={client}>
            <FitsThumbnail url="/bad.fit" thumbUrl="/bad.jpg" alt="bad" isDark />
          </QueryClientProvider>,
        );
      });
      await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('error')); });
      await act(async () => { await vi.waitFor(() => expect(host.textContent).toContain('Damaged file')); });
      const text = host.textContent ?? '';
      act(() => root.unmount());
      return text;
    }

    await show();
    const again = await show();

    expect(again).not.toMatch(/422|Request failed/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
