// @vitest-environment jsdom
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { NightQuality } from '../../src/components/objectMedia/SubframeNights';
import type { NightQueueReport } from '../../src/lib/api/frameAnalysis';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

/** The status is the first thing loaded only once the row is near the viewport. */
class VisibleObserver {
  constructor(private readonly cb: IntersectionObserverCallback) {}
  observe() {
    this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  disconnect() {}
  unobserve() {}
}

/** What the nights call answers for one night: counts and slim frames (path, decision, grade), no metrics. */
function night(review: 'keep' | 'reject' | null): NightQueueReport {
  return {
    date: '2024-03-15',
    total: 1,
    measured: 1,
    pending: 0,
    failures: {},
    frames: [{
      path: 'M42/2024-03-15/sub_001.fit',
      review,
      verdict: { grade: 'bad', flags: ['clouds'] },
    }],
  };
}

async function render(review: 'keep' | 'reject' | null) {
  vi.stubGlobal('IntersectionObserver', VisibleObserver);
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, data: { objectId: 'M42', nights: [night(review)] } }),
  } as unknown as Response)));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <NightQuality objectId="M42" date="2024-03-15" />
        </ThemeProvider>
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await vi.waitFor(() => expect(host.textContent).not.toBe(''));
  });
  return { host, root };
}

async function cleanup(host: HTMLElement, root: ReturnType<typeof createRoot>) {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
}

describe('NightQuality', () => {
  it('reads decided once the flagged frame has a decision', async () => {
    const { host, root } = await render('keep');
    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toContain('All decided'));
    });
    expect(host.textContent).not.toContain('to decide');
    await cleanup(host, root);
  });

  it('counts a rejected flagged frame as decided too', async () => {
    const { host, root } = await render('reject');
    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toContain('All decided'));
    });
    await cleanup(host, root);
  });

  it('still says what is left while a decision is missing', async () => {
    const { host, root } = await render(null);
    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toContain('1 to decide'));
    });
    expect(host.textContent).not.toContain('All decided');
    await cleanup(host, root);
  });
});
