// @vitest-environment jsdom
// The object banner's "Review N frames" opens the viewer on the night, the same as the night's own button.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { FrameReview } from '../../src/components/frameReview/FrameReview';
import { waitFor } from './helpers/renderHook';

const api = vi.hoisted(() => ({ getFrameAnalysis: vi.fn(), queueFrameMeasuring: vi.fn(async () => ({})) }));
vi.mock('../../src/lib/api/frameAnalysis', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/lib/api/frameAnalysis')>()), ...api,
}));
vi.mock('../../src/components/GalleryModal', () => ({
  GalleryModal: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div data-testid="viewer" /> : null),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(async () => {
  await i18n.changeLanguage('en');
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

const row = (second: string) => ({
  path: `M31/a_20261017-2100${second}.fit`, name: `a_20261017-2100${second}.fit`, timestamp: `20261017-2100${second}`,
  thumbUrl: null, downloadUrl: '/x', file: { path: `M31/a_20261017-2100${second}.fit` }, metrics: null,
  verdict: { grade: 'bad', score: 10, flags: [], reasons: [] }, review: null, kept: false,
});

describe('a review asked for from outside the list', () => {
  it('opens the viewer once the frames load, and says it has done so', async () => {
    api.getFrameAnalysis.mockResolvedValue({
      objectId: 'M31', date: '2026-10-17', frames: [row('00'), row('30')], reference: null,
      measured: 2, total: 2, pending: 0, failures: {},
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const started = vi.fn();
    act(() => {
      createRoot(host).render(<ThemeProvider><QueryClientProvider client={client}>
        <FrameReview objectId="M31" objectName="M31" date="2026-10-17" isAdmin autoReview onAutoReviewStarted={started} />
      </QueryClientProvider></ThemeProvider>);
    });
    await waitFor(() => !!document.querySelector('[data-testid="viewer"]'), 'the viewer');
    expect(started).toHaveBeenCalled();
  });
});
