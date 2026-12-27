// @vitest-environment jsdom
import { beforeAll, describe, it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { flush, waitFor } from './helpers/renderHook';

const getLibraryLocation = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/api/storage', async original => ({
  ...(await original<typeof import('../../src/lib/api/storage')>()),
  getLibraryLocation,
}));
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));

import { LibraryUnavailableBanner } from '../../src/components/LibraryUnavailableBanner';

async function show(unavailable: { step: string; confirmed: boolean; slow: boolean }) {
  getLibraryLocation.mockResolvedValue({
    location: { available: false, locationType: 'network', pinned: false, defaultPath: '/data/library', unavailable: { detail: '', ...unavailable } },
    migration: null,
  });
  const client = new QueryClient();
  const host = document.createElement('div');
  act(() => {
    createRoot(host).render(
      <QueryClientProvider client={client}><MemoryRouter><LibraryUnavailableBanner /></MemoryRouter></QueryClientProvider>,
    );
  });
  await waitFor(() => client.getQueryState(['library-location'])?.status === 'success');
  await flush();
  return host;
}

beforeAll(async () => { await i18n.changeLanguage('en'); });

describe('LibraryUnavailableBanner', () => {
  it('shows nothing for a dropout that may pass', async () => {
    const host = await show({ step: 'marker-timeout', confirmed: false, slow: true });
    expect(host.textContent).toBe('');
  });

  it('never offers a reset for a share that is only slow', async () => {
    const host = await show({ step: 'marker-timeout', confirmed: true, slow: true });
    expect(host.textContent).toContain('Reconnect your library share');
    expect(host.querySelector('button')).toBeNull();
  });

  it('offers the reset when the share is missing', async () => {
    const host = await show({ step: 'host-unreachable', confirmed: true, slow: false });
    expect(host.querySelector('button')).not.toBeNull();
  });
});
