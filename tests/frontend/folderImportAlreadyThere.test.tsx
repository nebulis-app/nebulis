// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../../src/i18n';
import { FolderImportWizard } from '../../src/components/folderImport/FolderImportWizard';

const api = vi.hoisted(() => ({
  scanImportFolder: vi.fn(), commitFolderImport: vi.fn(), getImportStatus: vi.fn(),
  cancelImport: vi.fn(), discardImportTempSession: vi.fn(),
}));
vi.mock('../../src/lib/api/library', () => api);
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === label);

/** Runs the wizard to its last page with the given server counts and returns what it says. */
async function finish(filesImported: number, skippedFiles: number): Promise<string> {
  api.scanImportFolder.mockResolvedValue({
    truncated: false,
    objects: [{
      folderName: 'M 31', fileCount: 3, bytes: 30, unsortedCount: 0, targetObjectId: 'M31', catalogMatch: null,
      sessions: [{ date: '2025-01-10', fileCount: 3, confidence: 'high', source: 'filename' }],
    }],
  });
  api.commitFolderImport.mockResolvedValue({ started: true, objects: 1 });
  api.getImportStatus.mockResolvedValue({
    running: false, cancelled: false, filesDone: filesImported + skippedFiles, filesTotal: 3,
    objectsTotal: 1, objectsDone: 1, filesImported, skippedFiles, filesErrored: 0, error: null,
  });
  document.body.innerHTML = '';
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <FolderImportWizard rootPath="/pictures" onClose={() => {}} onDone={() => {}} />
      </QueryClientProvider>,
    );
  });
  await vi.waitFor(() => expect(button('Import')).toBeDefined());
  await act(async () => { button('Import')?.click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain('Import complete'));
  const text = document.body.textContent ?? '';
  act(() => root.unmount());
  return text;
}

describe('folder import wizard, importing the same files again', () => {
  it('does not claim to have imported files that were already there', async () => {
    const text = await finish(0, 3);
    expect(text).toContain('3 files were already in your library.');
    expect(text).not.toContain('imported into your library');
  });

  it('counts only the new files when some were already there', async () => {
    const text = await finish(1, 2);
    expect(text).toContain('1 file imported into your library');
    expect(text).toContain('2 files were already in your library.');
  });
});
