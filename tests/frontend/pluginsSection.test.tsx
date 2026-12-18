// @vitest-environment jsdom
/**
 * Settings → Plugins (components/settings/PluginsSection.tsx): read a manifest, untick what not to give, install, copy
 * the key shown once; then a plugin's row: paused, scopes, an update waiting for approval. The rules behind the API
 * (scopes, SSRF guard, keys) are covered in tests/backend/plugins.test.ts.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '../../src/hooks/useTheme';
import i18n from '../../src/i18n';
import enSettings from '../../src/locales/en/settings.json';
import { SETTINGS_NAV, visibleSettingsNav } from '../../src/components/settings/settingsNavItems';

const api = vi.hoisted(() => ({
  listPlugins: vi.fn(),
  previewPlugin: vi.fn(),
  installPlugin: vi.fn(),
  pluginHealth: vi.fn(),
  approvePlugin: vi.fn(),
}));
vi.mock('../../src/lib/api/plugins', async (orig) => ({ ...(await orig<object>()), ...api }));

import { PluginsSection } from '../../src/components/settings/PluginsSection';
import type { Plugin, PluginManifest } from '../../src/lib/api/plugins';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

const manifest: PluginManifest = {
  apiVersion: 1,
  id: 'dev.example.night-watch',
  name: 'Night watch',
  version: '1.0.0',
  author: 'Example',
  baseUrl: 'http://192.168.1.20:8787/',
  scopes: [
    { scope: 'library:read', reason: 'Review the nights' },
    { scope: 'location:read', reason: 'Show the site on its report' },
  ],
};
const plugin = (over: Partial<Plugin> = {}): Plugin => ({
  id: manifest.id, name: manifest.name, version: '1.0.0', manifestUrl: 'http://192.168.1.20:8787/manifest.json', manifest,
  scopes: ['library:read'], allowLocalNetwork: true, status: 'active', pendingManifest: null, keyPrefix: 'nebp-AbCdEf',
  lastUsedAt: null, createdAt: '2026-12-12T10:00:00.000Z', updatedAt: '2026-12-12T10:00:00.000Z', ...over,
});

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.pluginHealth.mockResolvedValue({ ok: true, status: 200, ms: 12, message: null });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(<ThemeProvider><QueryClientProvider client={client}><PluginsSection isDark={false} /></QueryClientProvider></ThemeProvider>);
  });
  // Two turns: the list, then each row's health check.
  for (let i = 0; i < 2; i++) await act(async () => { await new Promise(r => setTimeout(r, 0)); });
}

const text = () => host.textContent ?? '';
const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
async function click(el: Element) {
  await act(async () => { (el as HTMLElement).click(); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
}
async function type(el: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Settings → Plugins', () => {
  it('is in the admin-only System part of Settings', () => {
    const group = SETTINGS_NAV.find(g => g.id === 'plugins');
    expect(group).toMatchObject({ adminOnly: true, section: 'system' });
    expect(visibleSettingsNav(false).some(g => g.id === 'plugins')).toBe(false);
  });

  it('reads a manifest, installs with the scopes left ticked, and shows the key once', async () => {
    api.listPlugins.mockResolvedValue([]);
    api.previewPlugin.mockResolvedValue({ manifest, installed: false });
    api.installPlugin.mockResolvedValue({ plugin: plugin(), apiKey: 'nebp-secret' });
    await render();
    expect(text()).toContain(enSettings.plugins.none);

    await click(button(enSettings.plugins.add));
    await type(host.querySelector('input')!, 'http://192.168.1.20:8787/manifest.json');
    await click(host.querySelector('[role="switch"]')!);
    await click(button(enSettings.plugins.read));
    expect(api.previewPlugin).toHaveBeenCalledWith('http://192.168.1.20:8787/manifest.json', true);

    const consent = host.querySelector('[data-testid="plugin-consent"]')!;
    expect(consent.textContent).toContain('Night watch');
    expect(consent.textContent).toContain('192.168.1.20:8787');
    expect(consent.textContent).toContain(enSettings.plugins.scope.location_read);
    expect(consent.textContent).toContain('Show the site on its report');

    const boxes = consent.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect([...boxes].map(b => b.checked)).toEqual([true, true]);
    await click(boxes[1]);
    await click(button(enSettings.plugins.install));
    expect(api.installPlugin).toHaveBeenCalledWith('http://192.168.1.20:8787/manifest.json', true, ['library:read']);
    expect(host.querySelector<HTMLInputElement>('[data-testid="plugin-key"] input')?.value).toBe('nebp-secret');
  });

  it('shows the error the server gives for a manifest it will not read', async () => {
    api.listPlugins.mockResolvedValue([]);
    api.previewPlugin.mockRejectedValue(new Error('192.168.1.20 is on this machine or the local network.'));
    await render();
    await click(button(enSettings.plugins.add));
    await type(host.querySelector('input')!, 'http://192.168.1.20:8787/manifest.json');
    await click(button(enSettings.plugins.read));
    expect(text()).toContain('is on this machine or the local network');
  });

  it("lists a plugin with its state, its scopes and an update waiting for approval", async () => {
    // location:read was asked for at install and refused; planner:read is what the update adds.
    const next: PluginManifest = { ...manifest, version: '1.1.0', scopes: [...manifest.scopes, { scope: 'planner:read', reason: 'Show plans' }] };
    api.listPlugins.mockResolvedValue([plugin({ pendingManifest: next })]);
    api.approvePlugin.mockResolvedValue(plugin({ version: '1.1.0' }));
    await render();
    const row = host.querySelector('[data-testid="plugin-row"]')!;
    expect(row.textContent).toContain('Night watch');
    expect(row.textContent).toContain('nebp-AbCdEf');
    expect(row.textContent).toContain('Up, 12 ms');
    expect(row.textContent).toContain(enSettings.plugins.scope.library_read);
    expect(row.textContent).toContain('Version 1.1.0 is waiting for your approval.');
    expect(row.textContent).toContain(`It also asks to read: ${enSettings.plugins.scope.planner_read}.`);
    await click(button(enSettings.plugins.approve));
    // The server decides what an approval grants, so a refused scope cannot come back from here.
    expect(api.approvePlugin).toHaveBeenCalledWith(manifest.id);
  });

  it('does not call the health path of a paused plugin', async () => {
    api.listPlugins.mockResolvedValue([plugin({ status: 'paused' })]);
    await render();
    expect(host.querySelector('[data-testid="plugin-row"]')!.textContent).toContain(enSettings.plugins.paused);
    expect(api.pluginHealth).not.toHaveBeenCalled();
    expect(button(enSettings.plugins.resume)).toBeTruthy();
  });
});
