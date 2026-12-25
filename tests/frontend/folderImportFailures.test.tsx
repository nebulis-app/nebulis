// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll } from 'vitest';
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
const click = async (label: string) => {
  const found = button(label);
  expect(found, label).toBeDefined();
  await act(async () => { found?.click(); });
};

describe('folder import wizard, last page', () => {
  beforeAll(() => {
    api.scanImportFolder.mockResolvedValue({
      truncated: false,
      objects: [{
        folderName: 'M 31', fileCount: 3, bytes: 30, unsortedCount: 0, targetObjectId: 'M31', catalogMatch: null,
        sessions: [{ date: '2025-01-10', fileCount: 3, confidence: 'high', source: 'filename' }],
      }],
    });
    api.commitFolderImport.mockResolvedValue({ started: true, objects: 1 });
    api.getImportStatus.mockResolvedValue({
      running: false, cancelled: false, filesDone: 3, filesTotal: 3, objectsTotal: 1, objectsDone: 1,
      filesImported: 1, skippedFiles: 0, filesErrored: 2, error: '2 files could not be copied',
      failedFiles: [{ name: 'M 31/b.jpg', reason: 'server wording', code: 'diskFull' }, { name: 'M 31/c.jpg', reason: 'Size mismatch' }],
    });
  });

  it('names what was not copied, and Try again scans and imports again', async () => {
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
    await click('Import');
    await vi.waitFor(() => expect(document.body.textContent).toContain('Some files could not be copied'));

    expect(document.body.textContent).toContain('1 file imported, 2 could not be copied.');
    expect(document.body.textContent).toContain('M 31/b.jpg');
    expect(document.body.textContent).toContain('M 31/c.jpg');
    // A known cause is worded by the app, in the reader's language; anything else shows the server's text.
    expect(document.body.textContent).toContain('The disk is full');
    expect(document.body.textContent).not.toContain('server wording');
    expect(document.body.textContent).toContain('Size mismatch');
    expect(document.body.textContent).not.toContain('Import complete');

    await click('Try again');
    await vi.waitFor(() => expect(button('Import')).toBeDefined());
    expect(api.scanImportFolder).toHaveBeenCalledTimes(2);
    await click('Import');
    expect(api.commitFolderImport).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
  });
});
