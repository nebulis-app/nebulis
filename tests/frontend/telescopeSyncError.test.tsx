// @vitest-environment jsdom
/** Sync now in Settings, Telescopes shows why a sync failed on that page, not only in the Library. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import '../../src/i18n';
import { ConnectionSection } from '../../src/components/settings/ConnectionSection';

const status = vi.hoisted(() => ({ value: {} as object }));
vi.mock('../../src/lib/api/library', async original => ({
  ...await original<object>(), getImportStatus: vi.fn(async () => status.value), triggerImport: vi.fn(async () => ({ started: true })),
}));
vi.mock('../../src/lib/api/telescopes', async original => ({
  ...await original<object>(),
  listTelescopes: vi.fn(async () => [{ id: 's1', name: 'Backyard S50', kind: 'seestar-s50', color: '#fff', archivedAt: null, transports: [], sessionCount: 0 }]),
  getAllTelescopeStatus: vi.fn(async () => []),
}));
vi.mock('../../src/hooks/useTheme', async original => ({ ...await original<object>(), useTheme: () => ({ isDark: true }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;

it('shows the reason for the telescope that was synced here, and nothing before that', async () => {
  status.value = { running: false, telescopeId: 's1', error: 'The USB storage is not connected.', canceled: false };
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><ConnectionSection isDark form={{}} setForm={() => {}} /></QueryClientProvider></MemoryRouter>);
  });
  const sync = () => document.querySelector<HTMLButtonElement>('button[aria-label^="Sync now"]');
  await vi.waitFor(async () => { await act(async () => {}); expect(sync()).not.toBeNull(); });
  expect(document.body.textContent).not.toContain('not connected');
  await act(async () => { sync()!.click(); });
  await vi.waitFor(async () => { await act(async () => {}); expect(document.body.textContent).toContain('The USB storage is not connected.'); });
  act(() => root.unmount());
});
