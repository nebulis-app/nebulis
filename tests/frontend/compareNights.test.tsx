// @vitest-environment jsdom
/** Compare offers only nights that have a picture: a night without one carries the object's catalog photo (I5). */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, expect, it } from 'vitest';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { CompareView } from '../../src/pages/CompareView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const night = (date: string, hasPicture: boolean) => ({
  id: `M42_${date}`, date, objectId: 'M42', fileCount: hasPicture ? 2 : 0, stackedCount: hasPicture ? 1 : 0, hasPicture,
  thumbnailUrl: hasPicture ? `/api/library/file/thumbnail?path=M42/${date}.jpg` : '/api/library/objects/M42/thumbnail',
});

let root: Root;
beforeAll(async () => { await i18n.changeLanguage('en'); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });

function open(sessions: unknown[]) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['library-sessions', 'M42'], sessions);
  const box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  act(() => {
    root.render(
      <QueryClientProvider client={client}><ThemeProvider><MemoryRouter initialEntries={['/compare/M42']}>
        <Routes><Route path="/compare/:objectId" element={<CompareView />} /></Routes>
      </MemoryRouter></ThemeProvider></QueryClientProvider>,
    );
  });
}
const pictures = () => [...document.querySelectorAll('img')].map(i => decodeURIComponent(i.getAttribute('src') ?? ''));

it('starts with the two newest nights that have a picture', () => {
  open([night('2026-04-01', false), night('2026-03-20', true), night('2026-02-10', true), night('2026-01-05', true), night('2025-12-01', false)]);
  expect(pictures()).toEqual(['/api/library/file?path=M42/2026-02-10.jpg', '/api/library/file?path=M42/2026-03-20.jpg']);
});

it('leaves nights without a picture out of both lists', () => {
  open([night('2026-03-20', true), night('2026-02-10', true), night('2025-12-01', false)]);
  const choices = [...document.querySelectorAll('option')].map(o => o.textContent);
  expect(choices.filter(c => c?.includes('2025'))).toEqual([]);
  expect(choices.filter(c => c?.includes('2026'))).toHaveLength(4);
});
