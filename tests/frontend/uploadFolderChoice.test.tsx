// @vitest-environment jsdom
/** Dropping or choosing a folder to upload: a failure is said, left-out files are counted, and the folder's name goes along. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import '../../src/i18n';
import { ImportModal } from '../../src/components/ImportModal';

const api = vi.hoisted(() => ({
  uploadFolderTemp: vi.fn(), reportImportDebug: vi.fn(), preflightImportSpace: vi.fn(), discardImportTempSession: vi.fn(),
}));
vi.mock('../../src/lib/api/library', () => api);
vi.mock('../../src/lib/api/storage', () => ({
  locateFolderOnServer: vi.fn().mockResolvedValue({ path: null }), getClientLocality: vi.fn().mockResolvedValue({ sameMachine: false }),
}));
vi.mock('../../src/lib/api/telescopes', () => ({ listTelescopes: vi.fn().mockResolvedValue([]) }));
vi.mock('../../src/lib/api/settings', () => ({ getDebugLoggingStatus: vi.fn().mockResolvedValue({ enabled: false }) }));
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const page = () => document.body.textContent ?? '';
const press = async (label: string) => {
  const found = [...document.querySelectorAll('button')].find(b => b.textContent?.trim().startsWith(label));
  expect(found, label).toBeDefined();
  await act(async () => { found?.click(); });
};
const choose = async (paths: string[]) => {
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
  const files = paths.map(p => Object.defineProperty(new File(['x'], p.split('/').pop()!), 'webkitRelativePath', { value: p }));
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
};
const drop = async (items: object[]) => {
  // The box is the input's neighbor: the input cannot sit inside a button.
  const zone = document.querySelector('input[type=file]')!.previousElementSibling!;
  await act(async () => {
    zone.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: { items } }));
  });
};

beforeEach(async () => {
  api.preflightImportSpace.mockResolvedValue({ ok: true });
  api.uploadFolderTemp.mockResolvedValue({ tmpPath: '/t', tmpId: 'id', fileCount: 1 });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient()}><ImportModal onClose={() => {}} onReview={() => {}} /></QueryClientProvider>);
  });
  await press('Upload Data');
});
afterEach(() => { act(() => root.unmount()); vi.clearAllMocks(); document.body.innerHTML = ''; });

it('says a dropped folder could not be read, and stops spinning', async () => {
  const unreadable = {
    isFile: false, isDirectory: true, name: 'M31',
    createReader: () => ({ readEntries: (_ok: unknown, fail: (e: Error) => void) => fail(new Error('denied')) }),
  };
  await drop([{ webkitGetAsEntry: () => unreadable }]);
  expect(page()).toContain('could not be read');
  expect(page()).not.toContain('Reading folder');
});

it('takes every dropped folder, though the browser empties the list after the first', async () => {
  let open = true;
  const entry = (name: string) => ({ isFile: true, isDirectory: false, name, file: (ok: (f: File) => void) => { open = false; ok(new File(['x'], name)); } });
  await drop(['a.fit', 'b.fit'].map(n => ({ webkitGetAsEntry: () => (open ? entry(n) : null) })));
  expect(page()).toContain('2 files ready');
});

it('explains a folder with nothing it can import', async () => {
  await choose(['Raw/a.cr2', 'Raw/b.nef']);
  expect(page()).toMatch(/None of the 2 files/);
  expect(page()).toContain('FITS');
});

it('counts what is left out beside what is ready', async () => {
  await choose(['M31/a.fit', 'M31/b.cr2', 'M31/failed_c.fit', 'M31/.DS_Store']);
  expect(page()).toContain('1 file ready');
  expect(page()).toMatch(/2 files will be left out/);
});

it('sends the folder name with an upload whose top folder was taken off', async () => {
  await choose(['M31/LIGHTS/a.fit', 'M31/stacked/b.jpg']);
  await press('Next');
  await press('Next');
  await press('Upload & review');
  const call = api.uploadFolderTemp.mock.calls[0];
  expect(call[1]).toEqual(['LIGHTS/a.fit', 'stacked/b.jpg']);
  expect(call[6]).toBe('M31');
});
