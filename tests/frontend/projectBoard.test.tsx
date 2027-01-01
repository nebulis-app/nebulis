// @vitest-environment jsdom
/** The board tab: each project in its column, the data in no project, and the moves an admin can make. */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { ProjectBoard } from '../../src/components/projects/ProjectBoard';
import type { Board, BoardProject } from '../../src/lib/api/board';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ board: null as unknown, moves: [] as unknown[], finished: [] as string[] }));
vi.mock('../../src/lib/api/board', async (original) => ({
  ...(await original<typeof import('../../src/lib/api/board')>()),
  getBoard: async () => api.board,
  moveBoardProject: async (id: string, stage: string | null) => { api.moves.push([id, stage]); return {}; },
}));
vi.mock('../../src/lib/api/projects', async (original) => ({
  ...(await original<typeof import('../../src/lib/api/projects')>()),
  updateProject: async (id: string) => { api.finished.push(id); return {}; },
}));

const card = (over: Partial<BoardProject>): BoardProject => ({
  id: 'p', objectId: 'M42', objectName: 'M42', name: 'M42', status: 'collecting', finishedAt: null, includeNewNights: true,
  nights: ['2026-12-20'], subFrames: 10, exposureSec: 3600, unstackedNights: 0, goal: null, pictureUrl: null, updatedAt: '2026-12-20T10:00:00.000Z',
  stage: 'collecting', autoStage: 'collecting', movedAt: null, publication: null, nightsSincePublished: 0, ...over,
});

const board = (): Board => ({
  stages: ['new', 'collecting', 'ready', 'processing', 'review', 'publish', 'published', 'paused'],
  projects: [
    card({ id: 'a', name: 'Orion', stage: 'ready', autoStage: 'ready', status: 'ready', unstackedNights: 2 }),
    card({ id: 'b', name: 'Heart', objectId: 'IC1805', objectName: 'IC1805', stage: 'review', autoStage: 'review', status: 'stacked' }),
    card({
      id: 'c', name: 'Pinwheel', objectId: 'M101', objectName: 'M101', stage: 'published', autoStage: 'published', nightsSincePublished: 3,
      publication: { astrobinUrl: 'https://app.astrobin.com/i/abc123', astrobinAt: '2026-12-01T10:00:00.000Z', redditUrl: null, redditAt: null },
    }),
    card({ id: 'd', name: 'Rosette', objectId: 'NGC2237', objectName: 'NGC2237', stage: 'processing', autoStage: 'ready', movedAt: '2026-12-22T10:00:00.000Z' }),
  ],
  loose: { total: 1, objects: [{ objectId: 'NGC7000', objectName: 'North America', nights: ['2026-12-28'], subFrames: 20, exposureSec: 7200, goals: [], projects: [] }] },
});

let root: Root | null = null;
const onStart = vi.fn();

beforeAll(async () => {
  await i18n.changeLanguage('en');
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ''; api.moves = []; api.finished = []; onStart.mockReset(); });

const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise(r => setTimeout(r, 10)); }); };

async function open(isAdmin = true) {
  api.board = board();
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => root!.render(
    <QueryClientProvider client={client}><ThemeProvider><MemoryRouter>
      <ProjectBoard isAdmin={isAdmin} onStart={onStart} onAdd={() => {}} />
    </MemoryRouter></ThemeProvider></QueryClientProvider>,
  ));
  await settle();
  return host;
}

const column = (host: HTMLElement, stage: string) => host.querySelector(`section[aria-label="${stage}"]`) as HTMLElement;
const button = (el: HTMLElement, label: string) => Array.from(el.querySelectorAll('button')).find(b => b.textContent === label)!;

describe('ProjectBoard', () => {
  it('puts each project in its column and the loose data under New nights', async () => {
    const host = await open();
    expect(host.querySelectorAll('section')).toHaveLength(8);
    expect(column(host, 'new').textContent).toContain('North America');
    expect(column(host, 'ready').textContent).toContain('Orion');
    expect(column(host, 'ready').textContent).toContain('2 nights not stacked');
    expect(column(host, 'review').textContent).toContain('Heart');
    expect(column(host, 'processing').textContent).toContain('Rosette');
    expect(column(host, 'collecting').textContent).toContain('Nothing here');
    const published = column(host, 'published');
    expect(published.querySelector('a[href="https://app.astrobin.com/i/abc123"]')).not.toBeNull();
    expect(published.textContent).toContain('+3 nights since');
  });

  it('moves a card from its buttons and its menu, and gives it back to the board', async () => {
    const host = await open();
    act(() => button(column(host, 'ready'), 'Start processing').click());
    await settle();
    act(() => button(column(host, 'published'), 'Reprocess: back to Ready').click());
    await settle();
    act(() => button(column(host, 'processing'), 'Auto').click());
    await settle();
    const select = column(host, 'review').querySelector('select')!;
    act(() => { select.value = 'paused'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await settle();
    expect(api.moves).toEqual([['a', 'processing'], ['c', 'ready'], ['d', null], ['b', 'paused']]);

    act(() => button(column(host, 'review'), 'Mark as final').click());
    await settle();
    expect(api.finished).toEqual(['b']);

    act(() => button(column(host, 'new'), 'Start project').click());
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ objectId: 'NGC7000' }));
  });

  it('shows no move for a viewer', async () => {
    const host = await open(false);
    expect(host.querySelectorAll('select')).toHaveLength(0);
    expect(host.textContent).not.toContain('Start processing');
    expect(host.textContent).not.toContain('Start project');
  });
});
