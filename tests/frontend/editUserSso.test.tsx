// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import enSettings from '../../src/locales/en/settings.json';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { EditUserModal } from '../../src/components/settings/EditUserModal';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

async function render(identities: unknown[]): Promise<string> {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['user-identities', 'u2'], identities);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const user = { id: 'u2', username: 'alex', email: 'alex@example.com', displayName: 'Alex', role: 'viewer' as const };
  await act(async () => {
    root.render(<QueryClientProvider client={client}><ThemeProvider><EditUserModal isDark user={user} adminCount={1} onClose={() => {}} /></ThemeProvider></QueryClientProvider>);
  });
  const html = document.body.innerHTML;
  await act(async () => root.unmount());
  host.remove();
  return html;
}

describe('EditUserModal linked sign-ins', () => {
  it('lists the account\'s single sign-on links with a named Unlink button', async () => {
    const html = await render([{ id: 'i1', issuer: 'https://auth.example.com/o/n/', email: 'alex@work.example', createdAt: 1, lastLoginAt: null }]);
    expect(html).toContain(enSettings.editUserModal.linkedSignIns);
    expect(html).toContain('alex@work.example');
    expect(html).toContain('auth.example.com');
    expect(html).toContain('aria-label="Unlink alex@work.example"');
  });

  it('shows nothing about single sign-on when there is no link', async () => {
    expect(await render([])).not.toContain(enSettings.editUserModal.linkedSignIns);
  });

  it('says what a password reset removes', () => {
    expect(enSettings.editUserModal.resetPasswordConfirmMessage).toMatch(/API keys/);
    expect(enSettings.editUserModal.resetPasswordConfirmMessage).toMatch(/single sign-on/);
  });
});
