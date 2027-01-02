// @vitest-environment jsdom
/** The Compare window on an object page offers only nights with a picture, as the Compare page does. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import '../../src/i18n';
import { CompareSessionsModal } from '../../src/components/CompareSessionsModal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const night = (date: string, hasPicture: boolean) => ({
  id: `M81_${date}`, date, objectId: 'M81', stackedCount: 1, hasPicture,
  thumbnailUrl: hasPicture ? `/api/library/file/thumbnail?path=M81/${date}.jpg` : '/api/library/objects/M81/thumbnail',
});
vi.mock('../../src/lib/api/library', () => ({
  // Newest first, as the server sends them. The newest night has no picture of its own.
  getLibrarySessions: async () => [night('2026-03-05', false), night('2026-02-05', true), night('2026-01-05', true)],
}));
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));

it('never puts the catalog picture up as one of your nights', async () => {
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <CompareSessionsModal objectId="M81" onClose={() => {}} />
      </QueryClientProvider>,
    );
  });
  await vi.waitFor(() => expect(document.querySelectorAll('img').length).toBeGreaterThan(0));
  const sources = [...document.querySelectorAll('img')].map(img => img.getAttribute('src') ?? '');
  expect(sources.filter(src => src.includes('/objects/M81/thumbnail'))).toEqual([]);
  expect(document.body.textContent).not.toContain('Mar 5');
  act(() => root.unmount());
});
