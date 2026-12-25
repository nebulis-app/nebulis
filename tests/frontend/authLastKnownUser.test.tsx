// @vitest-environment jsdom
// A re-check that fails (too many requests, a dropped connection) must not take the admin controls away.
import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ getCurrentUser: vi.fn() }));
vi.mock('../../src/lib/api/auth', async original => ({
  ...(await original<typeof import('../../src/lib/api/auth')>()), ...api,
}));

import { ApiRequestError, clearAuthToken, setAuthToken } from '../../src/lib/api/client';
import { AuthProvider, useAuth } from '../../src/contexts/AuthContext';
import { flush, renderHook, waitFor } from './helpers/renderHook';

function mount() {
  const client = new QueryClient();
  // The provider retries three times with growing waits; the tests need the end result only.
  client.setQueryDefaults(['current-user'], { retry: false });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}><AuthProvider>{children}</AuthProvider></QueryClientProvider>
  );
  return { client, auth: renderHook(useAuth, wrapper).result };
}

describe('who is signed in', () => {
  beforeEach(() => { api.getCurrentUser.mockReset(); setAuthToken('x'); });

  it('keeps the last confirmed role when a later check fails', async () => {
    api.getCurrentUser.mockResolvedValue({ id: '1', username: 'a', role: 'admin' });
    const { client, auth } = mount();
    await waitFor(() => auth.current.isAdmin);
    act(() => {
      client.getQueryCache().find({ queryKey: ['current-user'] })!.setState({ status: 'error', error: new ApiRequestError('busy', 429, 'RATE_LIMITED') });
    });
    await flush();
    expect(auth.current).toMatchObject({ role: 'admin', isAdmin: true, isLoaded: true });
  });

  it('forgets the role when the session ends, so the next person does not start with it', async () => {
    api.getCurrentUser.mockResolvedValue({ id: '1', username: 'a', role: 'admin' });
    const { auth } = mount();
    await waitFor(() => auth.current.isAdmin);
    clearAuthToken();
    act(() => { window.dispatchEvent(new CustomEvent('nebulis:auth-cleared')); });
    api.getCurrentUser.mockReturnValue(new Promise(() => {}));
    setAuthToken('y');
    act(() => { auth.current.refresh(); });
    await flush();
    expect(auth.current).toMatchObject({ role: null, isAdmin: false });
  });
});
