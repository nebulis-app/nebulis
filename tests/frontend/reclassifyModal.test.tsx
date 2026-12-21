// @vitest-environment jsdom
import { describe, it, expect, beforeAll, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { ReclassifyModal } from '../../src/components/objectDetail/ReclassifyModal';
import { reclassifyTargets, type ReclassifyTarget } from '../../src/lib/reclassifyTargets';
import type { AstroObject } from '../../src/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({
  reclassifyObject: vi.fn(async () => ({ mode: 'merge', objectId: 'C2025A6Lemmon' })),
  searchDsoCatalog: vi.fn(async () => ({ results: [] })),
}));
vi.mock('../../src/lib/api/library', async (orig) => ({ ...(await orig<object>()), reclassifyObject: api.reclassifyObject }));
vi.mock('../../src/lib/api/planner', async (orig) => ({ ...(await orig<object>()), searchDsoCatalog: api.searchDsoCatalog }));

const object = (id: string, name: string, type: string, over: Partial<AstroObject> = {}) => ({
  id, catalogId: id, folderName: name, name, type, constellation: 'Unknown', description: '',
  hasSubFrames: false, thumbnailUrl: '', sessionsUrl: '', filesUrl: '', subFramesUrl: null, sessionCount: 2, ...over,
}) satisfies AstroObject;

const STAR = object('TYC1495-1515-1', 'TYC 1495-1515-1', 'Unknown');
const COMET = object('C2025A6Lemmon', 'C 2025 A6 Lemmon', 'Comet');
const M31 = object('M31', 'Andromeda Galaxy', 'Galaxy', { aliases: ['NGC224'] });
const LIBRARY = [STAR, COMET, M31, object('DWARFVideos', 'DWARF Videos', 'Timelapse')];
const catalogEntry = (id: string, name = id): ReclassifyTarget =>
  ({ id, ngcName: id, name, type: 'Galaxy', constellation: null, commonNames: [], aliases: [] });

describe('reclassifyTargets', () => {
  const ids = (q: string, catalog: ReclassifyTarget[] = []) => reclassifyTargets(q, STAR.id, catalog, LIBRARY).map(r => r.id);

  it.each(['C 2025 A6 Lemmon', 'C/2025 A6 (Lemmon)', 'c2025a6', 'lemmon'])('finds a library comet typed as "%s"', q => {
    expect(ids(q)).toEqual([COMET.id]);
  });

  it('leaves out the object being reclassified and the capture collections', () => {
    expect(ids('TYC 1495')).toEqual([]);
    expect(ids('DWARF')).toEqual([]);
  });

  it('lists an object found in both sources once', () => {
    expect(ids('M31', [catalogEntry('M31')])).toEqual(['M31']);
  });

  it('puts an exact catalog match above a partial library match', () => {
    expect(ids('M3', [catalogEntry('M3')])).toEqual(['M3', 'M31']);
  });
});

describe('ReclassifyModal', () => {
  let root: Root | null = null;
  let container: HTMLElement | null = null;

  beforeAll(async () => { await i18n.changeLanguage('en'); });
  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    vi.useRealTimers();
  });

  const button = (text: string) =>
    Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes(text)) as HTMLButtonElement;

  it('merges a star-named object into a comet that only the library knows', async () => {
    vi.useFakeTimers();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(['library-objects'], LIBRARY);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ThemeProvider>
            <ReclassifyModal objectId={STAR.id} displayName={STAR.name} onClose={() => {}} />
          </ThemeProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    ));

    const input = document.querySelector<HTMLInputElement>('input:not([type="checkbox"])')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'C 2025 A6 Lemmon');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(document.body.textContent).not.toContain('No matches');
    expect(button('C 2025 A6 Lemmon').textContent).toContain('In your library');

    act(() => button('C 2025 A6 Lemmon').click());
    expect(document.body.textContent).toContain('Merges into your existing object (2 sessions)');
    await act(async () => {
      Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Reclassify')!.click();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(api.reclassifyObject).toHaveBeenCalledWith('TYC1495-1515-1', 'C2025A6Lemmon', true);
  });
});
