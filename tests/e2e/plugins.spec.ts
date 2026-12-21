import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, json, ok } from './fixtures/mocks';

/**
 * Settings → Plugins, events: the consent screen lists the events a plugin wants, and each
 * plugin shows the events it gets, how many reached it, and its last failure.
 */

const manifest = {
  apiVersion: 1, id: 'dev.example.watch', name: 'Night watch', version: '1.2.0', author: 'Example', baseUrl: 'http://127.0.0.1:8787/',
  scopes: [{ scope: 'library:read', reason: 'Review each night' }],
  events: ['session.imported', 'night.ended', 'frame.added'],
};

const plugin = {
  id: manifest.id, name: manifest.name, version: manifest.version, manifestUrl: 'http://127.0.0.1:8787/manifest.json', manifest,
  scopes: ['library:read'], allowLocalNetwork: true, status: 'active', pendingManifest: null, keyPrefix: 'nebp-AbCdEf',
  lastUsedAt: '2026-12-20T22:00:00Z', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  deliveries: { delivered: 12, dropped: 1, lastAt: '2026-12-21T06:00:00Z', lastError: 'The plugin answered 500' },
  events: { subscribed: ['session.imported', 'night.ended'], ignored: ['frame.added'], delivery: 'webhook', pending: 2, failures: 1, openUntil: null },
};

async function mockPlugins(page: Page, list: unknown[]) {
  await page.route('**/api/plugins', r => r.fulfill(json(ok(list))));
  await page.route('**/api/plugins/preview', r => r.fulfill(json(ok({ manifest, installed: false }))));
  await page.route('**/api/plugins/*/health', r => r.fulfill(json(ok({ ok: true, status: 200, ms: 12, message: null }))));
}

async function open(page: Page) {
  await page.goto('/settings?tab=plugins');
  await expect(page.getByRole('heading', { name: 'Plugins' }).first()).toBeVisible();
}

test.describe('Settings → Plugins: events', () => {
  test('a plugin shows the events it gets and how their delivery went', async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await mockPlugins(page, [plugin]);
    await open(page);
    const events = page.getByTestId('plugin-events');
    await expect(events).toContainText("Events (posted to the plugin): a night's files are imported, the night ends");
    await expect(events).toContainText('12 delivered · 1 given up · 2 waiting');
    await expect(events).toContainText('Last failure: The plugin answered 500');
    await expect(events).toContainText('Not sent (unknown here, or outside what it may read): frame.added');
  });

  test("a plugin that wants no event shows no events line", async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await mockPlugins(page, [{ ...plugin, manifest: { ...manifest, events: null }, events: { ...plugin.events, subscribed: [], ignored: [] } }]);
    await open(page);
    await expect(page.getByTestId('plugin-row')).toBeVisible();
    await expect(page.getByTestId('plugin-events')).toHaveCount(0);
  });

  test('the consent screen lists the events it wants, leaving out those Nebulis does not know', async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await mockPlugins(page, []);
    await open(page);
    await page.getByRole('button', { name: 'Add a plugin' }).click();
    await page.getByPlaceholder('https://example.dev/nebulis-plugin.json').fill('http://127.0.0.1:8787/manifest.json');
    await page.getByRole('button', { name: 'Read the manifest' }).click();
    const asks = page.getByTestId('plugin-consent-events');
    await expect(asks).toContainText('It wants to be told when:');
    await expect(asks.getByRole('listitem')).toHaveText(["a night's files are imported", 'the night ends']);
  });
});

test.describe('Settings → Plugins: a pasted manifest', () => {
  test('installs a tool that only reads, from its manifest pasted, and posts the text', async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    const tool = { apiVersion: 1, id: 'dev.example.script', name: 'My script', version: '1.0.0', scopes: [{ scope: 'library:read', reason: 'Read my nights' }] };
    const bodies: unknown[] = [];
    await page.route('**/api/plugins', r => r.request().method() === 'POST'
      ? (bodies.push(r.request().postDataJSON()), r.fulfill(json(ok({ plugin: { ...plugin, ...tool, manifest: tool, manifestUrl: null, events: { ...plugin.events, subscribed: [], ignored: [] } }, apiKey: 'nebp-secret' }))))
      : r.fulfill(json(ok([]))));
    await page.route('**/api/plugins/preview', r => { bodies.push(r.request().postDataJSON()); return r.fulfill(json(ok({ manifest: tool, installed: false }))); });
    await open(page);
    await page.getByRole('button', { name: 'Add a plugin' }).click();
    await page.getByRole('radio', { name: 'Paste the manifest' }).click();
    await page.getByTestId('plugin-manifest-paste').fill(JSON.stringify(tool));
    await page.getByRole('button', { name: 'Read the manifest' }).click();
    await expect(page.getByTestId('plugin-consent')).toContainText('reads only, Nebulis never calls it');
    await page.getByRole('button', { name: 'Install' }).click();
    await expect(page.getByTestId('plugin-key').locator('input')).toHaveValue('nebp-secret');
    expect(bodies).toEqual([
      { manifestJson: JSON.stringify(tool), allowLocalNetwork: false },
      { manifestJson: JSON.stringify(tool), allowLocalNetwork: false, scopes: ['library:read'] },
    ]);
  });
});

test.describe('Settings → Plugins: reference schemas', () => {
  test('links the three JSON Schemas, opened in a new tab', async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await mockPlugins(page, [plugin]);
    await open(page);
    const line = page.getByTestId('plugin-schemas');
    await expect(line).toContainText('Writing a plugin? Reference JSON Schemas:');
    for (const [name, label] of [['manifest', 'manifest'], ['panel', 'panel answer'], ['action', 'action answer']]) {
      const link = line.getByRole('link', { name: label, exact: true });
      await expect(link).toHaveAttribute('href', `/api/v1/plugins/schema/${name}.json`);
      await expect(link).toHaveAttribute('target', '_blank');
    }
  });
});
