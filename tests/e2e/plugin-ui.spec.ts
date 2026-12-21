import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, mockViewerAuth, json, ok } from './fixtures/mocks';

/**
 * Plugin panels and actions (jjmartres/nebulis#7), with a mocked plugin: the page places what GET /plugins/ui lists,
 * draws each panel's blocks, shows a failing one as "Plugin unavailable", and runs an action from a night's … menu.
 */

const entry = (id: string, slot: string, title: string, kind: 'panel' | 'action', allowed = true) => ({
  pluginId: 'dev.example.agent', pluginName: 'Agent', id, slot, title, kind, allowed,
});

async function mockPluginUi(page: Page, opts: { actionAllowed?: boolean } = {}) {
  const posts: unknown[] = [];
  await page.route('**/api/plugins/ui', r => r.fulfill(json(ok([
    entry('tonight', 'dashboard.card', 'Tonight', 'panel'),
    entry('broken', 'dashboard.card', 'Broken card', 'panel'),
    entry('history', 'object.tab', 'Agent history', 'panel'),
    entry('report', 'observation.side', 'Night report', 'panel'),
    entry('analyse', 'observation.actions', 'Analyse with Agent', 'action', opts.actionAllowed ?? true),
  ]))));
  await page.route('**/api/plugins/dev.example.agent/ui/**', async r => {
    const id = new URL(r.request().url()).pathname.split('/').pop();
    if (r.request().method() === 'POST') {
      posts.push(r.request().postDataJSON());
      await r.fulfill(json(ok({ ok: true, message: 'Analysis queued', blocks: [{ type: 'keyValue', items: [{ key: 'Position', value: 2 }] }] })));
      return;
    }
    if (id === 'broken') { await r.fulfill(json(ok({ available: false, reason: 'timeout' }))); return; }
    const blocks: Record<string, unknown[]> = {
      tonight: [{ type: 'markdown', text: 'Clear until **03:10**' }],
      history: [{ type: 'table', columns: ['Night', 'Verdict'], rows: [['2024-03-15', 'Good']] }],
      report: [{ type: 'keyValue', items: [{ key: 'Frames', value: 120 }] }, { type: 'markdown', text: '<script>window.__pwned = 1</script>' }],
    };
    await r.fulfill(json(ok({ available: true, blocks: blocks[id ?? ''] ?? [] })));
  });
  return posts;
}

test.describe('Plugin panels and actions', () => {
  test('cards on the Library page, a failing one shown as unavailable', async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await mockPluginUi(page);
    await page.goto('/');
    const tonight = page.getByRole('region', { name: 'Tonight' });
    await expect(tonight).toContainText('Clear until 03:10');
    await expect(tonight.locator('strong')).toHaveText('03:10');
    await expect(page.getByRole('region', { name: 'Broken card' }).getByTestId('plugin-unavailable')).toHaveText('Plugin unavailable');
  });

  test('a panel under the nights on the Classic object page', async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await mockPluginUi(page);
    await page.goto('/object/M42?view=nights');
    await expect(page.getByRole('region', { name: 'Agent history' }).locator('td')).toHaveText(['2024-03-15', 'Good']);
  });

  test('a tab on the Combined object page, kept in the address', async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await mockPluginUi(page);
    await page.goto('/object/M42?view=media');
    await page.getByTestId('plugin-tab').filter({ hasText: 'Agent history' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Agent history' }).locator('td')).toHaveText(['2024-03-15', 'Good']);
    await expect(page).toHaveURL(/plugin=dev\.example\.agent%2Fhistory|plugin=dev\.example\.agent\/history/);
  });

  test("a night's panel draws text as text, and its action runs from the … menu", async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    const posts = await mockPluginUi(page);
    await page.goto('/observations/M42/2024-03-15');
    const report = page.getByRole('region', { name: 'Night report' });
    await expect(report).toContainText('Frames');
    await expect(report).toContainText('<script>window.__pwned = 1</script>');
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();

    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Analyse with Agent' }).click();
    const result = page.getByTestId('plugin-action-result');
    await expect(result).toContainText('Analysis queued');
    await expect(result.locator('dd')).toHaveText('2');
    expect(posts).toEqual([{ objectId: 'M42', date: '2024-03-15' }]);
  });

  test('a viewer sees the action but cannot run it', async ({ page }) => {
    await mockViewerAuth(page);
    await mockAllRoutes(page);
    await mockPluginUi(page, { actionAllowed: false });
    await page.goto('/observations/M42/2024-03-15');
    await page.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Analyse with Agent' })).toBeDisabled();
  });
});
