// @vitest-environment jsdom
/** "Restore everything" counts a deleted object that comes back, not only one the library never had. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import '../../src/i18n';
import { ArchiveDiskModal } from '../../src/components/settings/ArchiveDiskModal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../src/lib/api/storage', () => ({
  getArchivedObjects: async () => ({ objects: [{ folderName: 'M42', objectId: 'M42', name: 'M42', fileCount: 1, sizeBytes: 10, missingLocally: 1, willCreate: true }] }),
  getArchivedFiles: async () => ({ files: [{ relPath: 'a.fit', presentLocally: false, sizeBytes: 10 }] }),
  restoreArchivedFiles: async () => ({ restored: 1, skipped: 0, conflicts: [], failures: [], createdObjects: 0, revivedObjects: 1 }),
}));

vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));

const press = async (pattern: RegExp) => {
  const find = () => [...document.querySelectorAll('button')].filter(b => pattern.test(b.textContent ?? '')).at(-1);
  await vi.waitFor(() => expect(find()).toBeDefined());
  await act(async () => { find()!.click(); });
};

it('says one object was added back when a deleted one is restored', async () => {
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <ArchiveDiskModal isDark onClose={() => {}} />
      </QueryClientProvider>,
    );
  });
  await press(/^Restore 1 object$/);
  await press(/^Restore 1 object$/); // the confirmation
  await vi.waitFor(() => expect(document.body.textContent).toContain('1 object added back'));
  act(() => root.unmount());
});
