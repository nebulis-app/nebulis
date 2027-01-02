// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { LibraryHealthSection } from '../../src/components/settings/LibraryHealthSection';
import type { DamagedCheck, DuplicateListing, LibraryAnalysis } from '../../src/lib/api/storage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({
  analyzeLibrary: vi.fn(), getDuplicateFiles: vi.fn(), getRenestStatus: vi.fn(), repairLibrary: vi.fn(), startRenest: vi.fn(),
  startDamagedCheck: vi.fn(), getDamagedCheck: vi.fn(), updateUnknownFolder: vi.fn(),
}));
vi.mock('../../src/lib/api/storage', () => api);

const ANALYSIS: LibraryAnalysis = {
  staleRecords: { count: 3, objects: 2 },
  missingObjects: [{ objectId: 'M76', folderName: 'M 76', fileRecords: 0 }],
  missingObjectCount: 1,
  layoutDrift: 0,
  flatObjects: 0,
  duplicateFiles: { count: 1, objects: 1, bytes: 10 },
  missingProcessed: { count: 0, objects: 0 },
  unreadable: 0,
  affected: {
    staleRecords: [{ objectId: 'M31', path: 'M 31/2026-01-01/a.fit' }, { objectId: 'M42', path: 'M 42/2026-01-02/b.fit' }],
    missingProcessed: [], missingObjects: [{ objectId: 'M76', path: 'M 76' }], layoutDrift: [], flatObjects: [],
  },
  unknownFolders: {
    folders: [
      { name: 'M 51 copy', files: 4, bytes: 2048, partial: false, objectId: 'M51', status: 'new', usedFolder: null },
      { name: 'Andromeda', files: 1, bytes: 1024, partial: false, objectId: 'M31', status: 'in-library', usedFolder: 'M 31' },
    ],
    ignored: [],
  },
  databaseFaults: 0,
  ranAt: '2026-01-03T00:00:00.000Z',
};
const DUPLICATES: DuplicateListing = {
  count: 1, objects: 1, bytes: 10, truncated: false,
  pairs: [{ objectId: 'C6', keep: 'C6/DWARF_RAW/c.fit', remove: 'C6/2026-09-15/c.fit', bytes: 10 }],
};

const DAMAGED: DamagedCheck = {
  running: false, done: 5, total: 5, count: 1, error: null,
  files: [{ objectId: 'M27', path: 'M 27/2026-01-01/d.fit', problem: 'truncated' }],
};

let host: HTMLDivElement;
let root: Root;
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name);
/** Let queries and mutations settle until `check` passes, however busy the machine is. */
const eventually = (check: () => void): Promise<void> =>
  vi.waitFor(async () => { await act(async () => { await new Promise(done => setTimeout(done, 5)); }); check(); }, { timeout: 5000 });
async function click(name: string): Promise<void> {
  await eventually(() => expect(button(name), name).toBeDefined());
  await act(async () => { button(name)?.click(); });
}
const dialog = () => document.querySelector('[role="dialog"]')?.textContent ?? '';

beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(async () => {
  api.analyzeLibrary.mockResolvedValue(ANALYSIS);
  api.getDuplicateFiles.mockResolvedValue(DUPLICATES);
  api.getRenestStatus.mockResolvedValue({ renest: { running: false }, flatObjects: 0 });
  api.startDamagedCheck.mockResolvedValue(DAMAGED);
  api.getDamagedCheck.mockResolvedValue(DAMAGED);
  api.updateUnknownFolder.mockResolvedValue({});
  api.repairLibrary.mockResolvedValue({ category: 'duplicateFiles', removed: 1 });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(<QueryClientProvider client={client}><ThemeProvider><MemoryRouter><LibraryHealthSection isDark /></MemoryRouter></ThemeProvider></QueryClientProvider>); });
  await click('Analyze library');
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.clearAllMocks(); });

describe('Library health lists', () => {
  it('lists the missing files by object, says when the list is cut, and does not scan again', async () => {
    await click('View list: Missing files');
    for (const text of ['M31', 'M 31/2026-01-01/a.fit', 'M42', 'M 42/2026-01-02/b.fit', 'Showing 2 of 3']) expect(dialog()).toContain(text);
    expect(api.analyzeLibrary).toHaveBeenCalledTimes(1);
    await click('Close');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('lists the folder of an object whose folder is gone', async () => {
    await click('View list: Objects with no folder');
    expect(dialog()).toContain('M 76');
  });

  it('shows which duplicate goes and which stays', async () => {
    await click('View list: Duplicate files');
    await eventually(() => expect(dialog()).toContain('RemoveC6/2026-09-15/c.fit'));
    expect(dialog()).toContain('KeepC6/DWARF_RAW/c.fit');
  });

  it('says what is wrong with a damaged file', async () => {
    await click('View list: Damaged files');
    expect(dialog()).toContain('Cut shortM 27/2026-01-01/d.fit');
  });

  it('asks before it deletes damaged files', async () => {
    api.repairLibrary.mockResolvedValue({ category: 'damagedFiles', removed: 1 });
    await click('Delete damaged files');
    expect(api.repairLibrary).not.toHaveBeenCalled();
    expect(dialog()).toContain('Delete damaged files?');
    await click('Cancel');
    expect(api.repairLibrary).not.toHaveBeenCalled();
    await click('Delete damaged files');
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(b => b.textContent === 'Delete damaged files');
    await act(async () => { confirm?.click(); });
    await eventually(() => expect(api.repairLibrary).toHaveBeenCalledWith('damagedFiles'));
  });

  it('adds only a folder whose object is free, and takes a handled folder off the list', async () => {
    await click('View list: Folders with no object');
    expect(button('Add to library: Andromeda')).toBeUndefined();
    expect(dialog()).toContain('M31 is already in the library, in the folder M 31.');
    await click('Add to library: M 51 copy');
    expect(api.updateUnknownFolder).toHaveBeenCalledWith('M 51 copy', 'add');
    await eventually(() => expect(dialog()).not.toContain('M 51 copy'));
    await click('Ignore: Andromeda');
    await eventually(() => expect(button('Stop ignoring: Andromeda')).toBeDefined());
  });

  it('asks before it deletes duplicates', async () => {
    await click('Remove duplicates');
    expect(api.repairLibrary).not.toHaveBeenCalled();
    expect(dialog()).toContain('Remove duplicate files?');
    await click('Cancel');
    expect(api.repairLibrary).not.toHaveBeenCalled();
    await click('Remove duplicates');
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(b => b.textContent === 'Remove duplicates');
    await act(async () => { confirm?.click(); });
    await eventually(() => expect(api.repairLibrary).toHaveBeenCalledWith('duplicateFiles'));
  });

  it('offers no list for a check that found nothing', async () => {
    await eventually(() => expect(button('View list: Missing files')).toBeDefined());
    expect(button('View list: Processed images with no file')).toBeUndefined();
  });
});
