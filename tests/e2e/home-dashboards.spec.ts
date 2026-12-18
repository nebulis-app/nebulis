/** Keeping Home dashboards of your own: save over, rename, revert, and the limit. Open, save as and delete are in home.spec.ts. */
import { test, expect, type Page } from '@playwright/test';
import { mockHome } from './fixtures/home';

const BOARD = [['moon', 3, 2], ['events', 3, 2], ['catalog', 3, 2]] as const;
const layout = JSON.stringify(BOARD.map(([type, w, h]) => ({ type, size: { w, h } })));
const stored = (names: string[]) => JSON.stringify({ a: 'd0', s: names.map((n, i) => ({ i: `d${i}`, n, l: BOARD.map(row => [...row]) })) });

async function open(page: Page, names = ['Backyard rig']) {
  await mockHome(page);
  await page.addInitScript(([l, d]) => {
    if (sessionStorage.getItem('home-seeded')) return;
    sessionStorage.setItem('home-seeded', '1');
    localStorage.setItem('nebulis-home-layout-v2', l);
    localStorage.setItem('nebulis-home-dashboards-v1', d);
  }, [layout, stored(names)]);
  await page.goto('/');
  await expect(page.locator('[data-home-widget]')).toHaveCount(3);
}

const switcher = (page: Page) => page.locator('button[aria-haspopup="menu"]:not([aria-label])').first();
const pick = async (page: Page, item: string) => {
  await switcher(page).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
};
const removeEvents = (page: Page) => page.locator('[data-home-widget="events"]').getByRole('button', { name: /^Remove / }).click();

test.use({ viewport: { width: 1600, height: 1100 } });

test.describe('Home dashboards of your own', () => {
  test('Save writes the changes into the dashboard', async ({ page }) => {
    await open(page);
    await pick(page, 'Edit dashboard');
    await removeEvents(page);
    await expect(switcher(page)).toContainText('Modified');
    await pick(page, 'Save');
    await expect(switcher(page)).not.toContainText('Modified');

    // Go away and come back: it opens as saved, not as it was before.
    await switcher(page).click();
    await page.getByRole('menuitemradio', { name: /Gallery/ }).click();
    await expect(page.locator('[data-home-widget="spotlight"]')).toBeVisible();
    await page.reload();
    await switcher(page).click();
    await page.getByRole('menuitemradio', { name: /Backyard rig/ }).click();
    await expect(page.locator('[data-home-widget]')).toHaveCount(2);
    await expect(page.locator('[data-home-widget="events"]')).toHaveCount(0);
  });

  test('Save is not offered when nothing has changed', async ({ page }) => {
    await open(page);
    await pick(page, 'Edit dashboard');
    await switcher(page).click();
    await expect(page.getByRole('menuitem', { name: 'Save as…' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Save', exact: true })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Revert changes' })).toHaveCount(0);
  });

  test('Revert changes goes back to the saved version, and can itself be undone', async ({ page }) => {
    await open(page);
    await pick(page, 'Edit dashboard');
    await removeEvents(page);
    await pick(page, 'Revert changes');
    await expect(page.locator('[data-home-widget]')).toHaveCount(3);
    await expect(switcher(page)).not.toContainText('Modified');
    await page.getByRole('status').filter({ hasText: 'Changes reverted' }).getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('[data-home-widget]')).toHaveCount(2);
    await expect(switcher(page)).toContainText('Modified');
  });

  test('Rename sticks, and will not take a name already in use', async ({ page }) => {
    await open(page, ['Backyard rig', 'Dark site']);
    await pick(page, 'Edit dashboard');
    await pick(page, 'Rename');
    const dialog = page.getByRole('dialog');
    const name = dialog.getByRole('textbox', { name: 'Name' });
    await name.fill('dark SITE');
    await expect(dialog.getByRole('alert')).toContainText('already have a dashboard with that name');
    await expect(dialog.getByRole('button', { name: 'Rename' })).toBeDisabled();
    await name.fill('   ');
    await expect(dialog.getByRole('button', { name: 'Rename' })).toBeDisabled();
    await name.fill('Balcony');
    await dialog.getByRole('button', { name: 'Rename' }).click();
    await expect(switcher(page)).toContainText('Balcony');
    await page.reload();
    await expect(switcher(page)).toContainText('Balcony');
  });

  test('at ten dashboards, Save as is off and says why', async ({ page }) => {
    await open(page, Array.from({ length: 10 }, (_, i) => `Board ${i + 1}`));
    await pick(page, 'Edit dashboard');
    await switcher(page).click();
    await expect(page.getByRole('menuitem', { name: 'Save as…' })).toBeDisabled();
    await expect(page.getByText('You can keep up to 10 dashboards. Delete one to save another.')).toBeVisible();
  });

  test('opening another dashboard can be undone, unsaved changes and all', async ({ page }) => {
    await open(page);
    await pick(page, 'Edit dashboard');
    await removeEvents(page);
    await switcher(page).click();
    await page.getByRole('menuitemradio', { name: /Gallery/ }).click();
    await expect(page.locator('[data-home-widget="spotlight"]')).toBeVisible();
    await page.getByRole('status').filter({ hasText: 'Opened Gallery' }).getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('[data-home-widget]')).toHaveCount(2);
    await expect(switcher(page)).toContainText('Backyard rig');
  });
});
