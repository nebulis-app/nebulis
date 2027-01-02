// @vitest-environment jsdom
/** Work that holds the library is named for what it is, and an import that meets it waits and then starts by itself. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../src/i18n';
import { ApiRequestError, fetchJSON } from '../../src/lib/api/client';
import { FolderImportWizard } from '../../src/components/folderImport/FolderImportWizard';
import { SyncSubframesModal } from '../../src/components/SyncSubframesModal';

const api = vi.hoisted(() => ({
  scanImportFolder: vi.fn(), commitFolderImport: vi.fn(), getImportStatus: vi.fn(), cancelImport: vi.fn(),
  discardImportTempSession: vi.fn(), syncSessionSubFrames: vi.fn(), syncObjectSubFrames: vi.fn(),
}));
vi.mock('../../src/lib/api/library', () => api);
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const answer = (status: number, error: object) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: false, error }), { status })));
const failure = async () => await fetchJSON('/x').catch((e: unknown) => e) as ApiRequestError;
const page = () => document.body.textContent ?? '';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); document.body.innerHTML = ''; });

describe('the message', () => {
  it('names the work that is running, and never calls it a library move', async () => {
    answer(409, { code: 'LIBRARY_BUSY', message: 'server text', work: 'linked-scan' });
    const err = await failure();
    expect(err.message).toMatch(/linked folder/i);
    expect(err.message).not.toMatch(/moved/i);
  });

  it('shows the server text when no work is named', async () => {
    answer(409, { code: 'LIBRARY_BUSY', message: 'A batch is already running. Wait for it to finish.' });
    expect((await failure()).message).toBe('A batch is already running. Wait for it to finish.');
  });
});

describe('waiting for it', () => {
  const busy = () => new ApiRequestError('An archive run is in progress.', 409, 'LIBRARY_BUSY', 'archive');
  const idle = { running: false, filesDone: 0, filesTotal: 0, skippedFiles: 0, error: null };
  beforeEach(() => {
    vi.resetAllMocks();
    api.getImportStatus.mockResolvedValue(idle);
    api.cancelImport.mockResolvedValue({});
    api.scanImportFolder.mockResolvedValue({
      truncated: false,
      objects: [{
        folderName: 'M 31', fileCount: 3, bytes: 30, unsortedCount: 0, targetObjectId: 'M31', catalogMatch: null,
        sessions: [{ date: '2025-01-10', fileCount: 3, confidence: 'high', source: 'filename' }],
      }],
    });
  });

  it('keeps a folder import waiting past a minute, says what for, then imports', async () => {
    vi.useFakeTimers();
    api.commitFolderImport.mockRejectedValue(busy());
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () => {
      root.render(<QueryClientProvider client={new QueryClient()}><FolderImportWizard rootPath="/pictures" onClose={() => {}} onDone={() => {}} /></QueryClientProvider>);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await act(async () => { [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Import')!.click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(90_000); });
    expect(page()).toContain('archive run');
    expect(api.commitFolderImport.mock.calls.length).toBeGreaterThan(21);

    api.commitFolderImport.mockResolvedValue({ started: true, objects: 1 });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(page()).not.toContain('Failed');
    expect(page()).toContain('Import complete');
    act(() => root.unmount());
  });

  it('does the same for a sub-frame sync', async () => {
    vi.useFakeTimers();
    api.syncObjectSubFrames.mockRejectedValueOnce(busy()).mockResolvedValue({ started: true });
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () => { root.render(<SyncSubframesModal objectId="M31" onClose={() => {}} onComplete={() => {}} />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(page()).toContain('archive run');
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(api.syncObjectSubFrames).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
  });
});
