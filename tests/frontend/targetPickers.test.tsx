// @vitest-environment jsdom
import { describe, it, expect, beforeAll, vi, afterEach } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { ReclassifyModal } from '../../src/components/objectDetail/ReclassifyModal';
import { MoveObservationModal } from '../../src/components/MoveObservationModal';
import { searchTargets, type SearchTarget } from '../../src/lib/targetSearch';
import type { AstroObject } from '../../src/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({
  reclassifyObject: vi.fn(async () => ({ mode: 'merge', objectId: 'C2025A6Lemmon' })),
  moveObservation: vi.fn(async () => ({ moved: 1 })),
  searchDsoCatalog: vi.fn(async () => ({ results: [] })),
}));
vi.mock('../../src/lib/api/library', async (orig) => ({ ...(await orig<object>()), reclassifyObject: api.reclassifyObject, moveObservation: api.moveObservation }));
vi.mock('../../src/lib/api/planner', async (orig) => ({ ...(await orig<object>()), searchDsoCatalog: api.searchDsoCatalog }));

const object = (id: string, name: string, type: string, over: Partial<AstroObject> = {}) => ({
  id, catalogId: id, folderName: name, name, type, constellation: 'Unknown', description: '',
  hasSubFrames: false, thumbnailUrl: '', sessionsUrl: '', filesUrl: '', subFramesUrl: null, sessionCount: 2, ...over,
}) satisfies AstroObject;

const STAR = object('TYC1495-1515-1', 'TYC 1495-1515-1', 'Unknown');
const COMET = object('C2025A6Lemmon', 'C 2025 A6 Lemmon', 'Comet');
const M31 = object('M31', 'Andromeda Galaxy', 'Galaxy', { aliases: ['NGC224'] });
const LIBRARY = [STAR, COMET, M31, object('DWARFVideos', 'DWARF Videos', 'Timelapse')];
const catalogEntry = (id: string, name = id): SearchTarget =>
  ({ id, ngcName: id, name, type: 'Galaxy', constellation: null, commonNames: [], aliases: [] });

describe('searchTargets', () => {
  const ids = (q: string, catalog: SearchTarget[] = []) => searchTargets(q, STAR.id, catalog, LIBRARY).map(r => r.id);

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

describe('the pickers', () => {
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

  const rememberBox = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

  async function openAndSearch(modal: ReactElement, query: string) {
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
            {modal}
          </ThemeProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    ));

    const input = document.querySelector<HTMLInputElement>('input:not([type="checkbox"])')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(400);
    });
  }

  it('Reclassify merges a star-named object into a comet that only the library knows', async () => {
    await openAndSearch(<ReclassifyModal objectId={STAR.id} displayName={STAR.name} onClose={() => {}} />, 'C 2025 A6 Lemmon');
    expect(document.body.textContent).not.toContain('No matches');
    expect(button('C 2025 A6 Lemmon').textContent).toContain('In your library');

    act(() => button('C 2025 A6 Lemmon').click());
    expect(document.body.textContent).toContain('Merges into your existing object (2 sessions)');
    // A comet moves on, so the old name is not remembered unless the user asks.
    expect(rememberBox().checked).toBe(false);
    await act(async () => {
      Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Reclassify')!.click();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(api.reclassifyObject).toHaveBeenCalledWith('TYC1495-1515-1', 'C2025A6Lemmon', false);
  });

  it('Reclassify remembers the name for a fixed target', async () => {
    await openAndSearch(<ReclassifyModal objectId={STAR.id} displayName={STAR.name} onClose={() => {}} />, 'M31');
    act(() => button('Andromeda Galaxy').click());
    expect(rememberBox().checked).toBe(true);
  });

  it('Reclassify keeps the user\'s own choice about remembering a comet', async () => {
    await openAndSearch(<ReclassifyModal objectId={STAR.id} displayName={STAR.name} onClose={() => {}} />, 'C 2025 A6 Lemmon');
    act(() => button('C 2025 A6 Lemmon').click());
    act(() => rememberBox().click());
    expect(rememberBox().checked).toBe(true);
    await act(async () => {
      Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Reclassify')!.click();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(api.reclassifyObject).toHaveBeenLastCalledWith('TYC1495-1515-1', 'C2025A6Lemmon', true);
  });

  it('Move observation sends a night to a comet that only the library knows', async () => {
    await openAndSearch(
      <MoveObservationModal isOpen onClose={() => {}} objectId={STAR.id} date="2025-10-20" displayName={STAR.name} formattedDate="Oct 20" />,
      'C 2025 A6 Lemmon',
    );
    expect(button('C 2025 A6 Lemmon').textContent).toContain('In your library');

    act(() => button('C 2025 A6 Lemmon').click());
    expect(document.body.textContent).toContain('Moving to: C2025A6Lemmon - C 2025 A6 Lemmon');
    await act(async () => {
      Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Move Observation')!.click();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(api.moveObservation).toHaveBeenCalledWith('TYC1495-1515-1', '2025-10-20', 'C2025A6Lemmon');
  });
});
