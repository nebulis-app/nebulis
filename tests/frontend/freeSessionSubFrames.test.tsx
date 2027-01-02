// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { SessionDetailModal } from '../../src/components/telescopeControl/SessionHistoryParts';
import type { ScopeLogSession, ScopeSubFolderScan } from '../../src/lib/api/seestarScope';

const deleteScopeSubFolders = vi.hoisted(() => vi.fn(async () => ({ results: [], bytesFreed: 2_500_000_000, filesDeleted: 150 })));
vi.mock('../../src/lib/api/seestarScope', async importOriginal => {
  const real = await importOriginal<typeof import('../../src/lib/api/seestarScope')>();
  return { ...real, deleteScopeSubFolders };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => { document.body.innerHTML = ''; deleteScopeSubFolders.mockClear(); });

const session = (over: Partial<ScopeLogSession> = {}): ScopeLogSession => ({
  id: 's1', telescopeId: 'a', night: '2026-11-18', startedAt: '2026-11-19T03:00:00Z', endedAt: '2026-11-19T05:00:00Z', reason: 'manual', target: 'NGC 925',
  samples: 100, durationS: 7200, startBattery: 90, endBattery: 70, minBattery: 70, pluggedIn: false, maxCpuTempC: 40, minSignalDbm: -60, minFreeMb: 20000,
  latitude: null, longitude: null, siteName: null, polarTotalDeg: null, polarAzimuthDeg: null, polarAltitudeDeg: null, polarAt: null,
  exposureS: 10, framesStacked: 100, framesDropped: 1, picture: null, health: null, healthFrames: [], objectId: 'NGC925', inLibrary: true, pictureUrl: null, ...over,
});

const scan = (folders: ScopeSubFolderScan['folders']): ScopeSubFolderScan => ({ folders, totalBytes: folders.reduce((n, f) => n + f.bytes, 0), syncsSubFrames: true });
const folder = (name: string, over: Partial<ScopeSubFolderScan['folders'][number]> = {}) => ({
  name, files: 150, frames: 50, bytes: 2_500_000_000, hasFolders: false, copied: 150, notCopied: 0, framesNotCopied: 0, notCopiedBytes: 0, ...over,
});

function open(s: ScopeLogSession, scanned: ScopeSubFolderScan) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['seestar-subs', 'a'], scanned);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(<ThemeProvider><QueryClientProvider client={client}><MemoryRouter>
      <SessionDetailModal isDark id="a" session={s} syncsSubFrames onClose={() => {}} />
    </MemoryRouter></QueryClientProvider></ThemeProvider>);
  });
  return root;
}

const text = () => document.body.textContent ?? '';
const button = (label: RegExp) => [...document.body.querySelectorAll('button')].find(b => label.test(b.textContent ?? ''));

describe('freeing a synced target\'s sub-frames from its session', () => {
  it('offers it when the library has the session and the telescope still holds that target\'s folder', () => {
    open(session(), scan([folder('NGC 925_sub'), folder('M31_sub')]));
    expect(text()).toContain("Sub-frames of this target still on the telescope: 50, 2.50 GB.");
    expect(button(/Free up 2\.50 GB/)).toBeDefined();
  });

  it('says so when some files have no copy in the library', () => {
    open(session(), scan([folder('NGC 925_sub', { notCopied: 12, framesNotCopied: 12 })]));
    expect(text()).toContain('12 of them are only on the telescope.');
  });

  it('is not offered before the session is in the library, or when the telescope holds no such folder', () => {
    open(session({ inLibrary: false }), scan([folder('NGC 925_sub')]));
    expect(text()).not.toContain('still on the telescope');
    document.body.innerHTML = '';
    open(session(), scan([folder('M31_sub')]));
    expect(text()).not.toContain('still on the telescope');
  });

  it('never offers a folder that holds another folder', () => {
    open(session(), scan([folder('NGC 925_sub', { hasFolders: true })]));
    expect(text()).not.toContain('still on the telescope');
  });

  it('asks again with the size, then deletes exactly that folder', async () => {
    open(session(), scan([folder('NGC 925_sub')]));
    act(() => { button(/Free up/)?.click(); });
    expect(text()).toContain('This cannot be undone.');
    expect(deleteScopeSubFolders).not.toHaveBeenCalled();
    await act(async () => { button(/Delete 2\.50 GB/)?.click(); });
    expect(deleteScopeSubFolders).toHaveBeenCalledWith('a', ['NGC 925_sub']);
    expect(text()).toContain('Freed 2.50 GB on the telescope.');
  });

  it('keeping backs out without deleting', () => {
    open(session(), scan([folder('NGC 925_sub')]));
    act(() => { button(/Free up/)?.click(); });
    act(() => { button(/^Keep$/)?.click(); });
    expect(deleteScopeSubFolders).not.toHaveBeenCalled();
    expect(button(/Free up/)).toBeDefined();
  });
});
