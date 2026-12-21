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
import i18n from '../../src/i18n';
import enSettings from '../../src/locales/en/settings.json';
import { SETTINGS_NAV, visibleSettingsNav } from '../../src/components/settings/settingsNavItems';

const api = vi.hoisted(() => ({
  listPlugins: vi.fn(),
  previewPlugin: vi.fn(),
  installPlugin: vi.fn(),
  pluginHealth: vi.fn(),
  approvePlugin: vi.fn(),
  getPluginDemo: vi.fn(),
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
  api.getPluginDemo.mockResolvedValue({ id: 'app.nebulis.night-log-demo', manifestUrl: 'http://127.0.0.1:5050/api/v1/plugin-demo/nebulis-plugin.json' });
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
    root.render(<QueryClientProvider client={client}><PluginsSection isDark={false} /></QueryClientProvider>);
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
async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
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
    expect(api.previewPlugin).toHaveBeenCalledWith({ manifestUrl: 'http://192.168.1.20:8787/manifest.json' }, true);

    const consent = host.querySelector('[data-testid="plugin-consent"]')!;
    expect(consent.textContent).toContain('Night watch');
    expect(consent.textContent).toContain('192.168.1.20:8787');
    expect(consent.textContent).toContain(enSettings.plugins.scope.location_read);
    expect(consent.textContent).toContain('Show the site on its report');

    const boxes = consent.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect([...boxes].map(b => b.checked)).toEqual([true, true]);
    await click(boxes[1]);
    await click(button(enSettings.plugins.install));
    expect(api.installPlugin).toHaveBeenCalledWith({ manifestUrl: 'http://192.168.1.20:8787/manifest.json' }, true, ['library:read']);
    expect(host.querySelector<HTMLInputElement>('[data-testid="plugin-key"] input')?.value).toBe('nebp-secret');
  });

  it('installs a pasted manifest, and a tool with no baseUrl shows it only reads', async () => {
    api.listPlugins.mockResolvedValue([]);
    const { baseUrl: _omit, ...keyOnly } = manifest;
    void _omit;
    api.previewPlugin.mockResolvedValue({ manifest: keyOnly, installed: false });
    api.installPlugin.mockResolvedValue({ plugin: plugin(), apiKey: 'nebp-secret' });
    await render();
    await click(button(enSettings.plugins.add));
    await click(host.querySelector('[role="radio"][aria-checked="false"]')!);
    const box = host.querySelector<HTMLTextAreaElement>('[data-testid="plugin-manifest-paste"]')!;
    const pasted = JSON.stringify(keyOnly);
    await type(box, pasted);
    await click(button(enSettings.plugins.read));
    expect(api.previewPlugin).toHaveBeenCalledWith({ manifestJson: pasted }, false);
    expect(host.querySelector('[data-testid="plugin-consent"]')!.textContent).toContain(enSettings.plugins.keyOnly);
    await click(button(enSettings.plugins.install));
    expect(api.installPlugin).toHaveBeenCalledWith({ manifestJson: pasted }, false, ['library:read', 'location:read']);
  });

  it('installs the demo plugin from its manifest URL on the usual consent screen, with nothing to copy', async () => {
    api.listPlugins.mockResolvedValue([]);
    const demo = { ...manifest, id: 'app.nebulis.night-log-demo', name: 'Night log (demo)', scopes: [manifest.scopes[0]] };
    api.previewPlugin.mockResolvedValue({ manifest: demo, installed: false });
    api.installPlugin.mockResolvedValue({ plugin: plugin({ id: demo.id, name: demo.name }), apiKey: 'nebp-demo' });
    await render();
    await click(host.querySelector('[data-testid="plugin-try-demo"]')!);
    const url = 'http://127.0.0.1:5050/api/v1/plugin-demo/nebulis-plugin.json';
    expect(api.previewPlugin).toHaveBeenCalledWith({ manifestUrl: url }, true);
    expect(host.querySelector('[data-testid="plugin-consent"]')!.textContent).toContain('Night log (demo)');
    await click(button(enSettings.plugins.install));
    expect(api.installPlugin).toHaveBeenCalledWith({ manifestUrl: url }, true, ['library:read']);
    const key = host.querySelector('[data-testid="plugin-key"]')!;
    expect(key.textContent).toContain(enSettings.plugins.demoKey);
    expect(key.querySelector('input')).toBeNull();
  });

  it('hides the demo button once the demo is installed', async () => {
    api.listPlugins.mockResolvedValue([plugin({ id: 'app.nebulis.night-log-demo' })]);
    await render();
    expect(host.querySelector('[data-testid="plugin-try-demo"]')).toBeNull();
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
    const next = { ...manifest, version: '1.1.0' };
    api.listPlugins.mockResolvedValue([plugin({ pendingManifest: next })]);
    api.approvePlugin.mockResolvedValue(plugin({ version: '1.1.0' }));
    await render();
    const row = host.querySelector('[data-testid="plugin-row"]')!;
    expect(row.textContent).toContain('Night watch');
    expect(row.textContent).toContain('nebp-AbCdEf');
    expect(row.textContent).toContain('Up, 12 ms');
    expect(row.textContent).toContain(enSettings.plugins.scope.library_read);
    expect(row.textContent).toContain('Version 1.1.0 is waiting for your approval.');
    expect(row.textContent).toContain(`It also asks to read: ${enSettings.plugins.scope.location_read}.`);
    await click(button(enSettings.plugins.approve));
    expect(api.approvePlugin).toHaveBeenCalledWith(manifest.id, ['library:read', 'location:read']);
  });

  it('does not call the health path of a paused plugin', async () => {
    api.listPlugins.mockResolvedValue([plugin({ status: 'paused' })]);
    await render();
    expect(host.querySelector('[data-testid="plugin-row"]')!.textContent).toContain(enSettings.plugins.paused);
    expect(api.pluginHealth).not.toHaveBeenCalled();
    expect(button(enSettings.plugins.resume)).toBeTruthy();
  });
});
