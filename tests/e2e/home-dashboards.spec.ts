/** Home dashboards of your own: New, editing with Done and Cancel, and rename, duplicate and delete from the menu. */
import { test, expect, type Page } from '@playwright/test';
import { mockHome } from './fixtures/home';

type Row = [type: string, w: number, h: number];
const BOARD: Row[] = [['moon', 3, 2], ['events', 3, 2], ['catalog', 3, 2]];

interface Seed { names?: string[]; active?: string; board?: Row[] }

async function open(page: Page, { names = ['Backyard rig'], active = 'd0', board = BOARD }: Seed = {}) {
  await mockHome(page);
  const layout = JSON.stringify(board.map(([type, w, h]) => ({ type, size: { w, h } })));
  const dashboards = JSON.stringify({ a: active, s: names.map((n, i) => ({ i: `d${i}`, n, l: board })) });
  // Once per tab: a reload has to see what the page saved, not this again.
  await page.addInitScript(([l, d, own]) => {
    if (sessionStorage.getItem('home-seeded')) return;
    sessionStorage.setItem('home-seeded', '1');
    if (own) localStorage.setItem('nebulis-home-layout-v2', l);
    localStorage.setItem('nebulis-home-dashboards-v1', d);
  }, [layout, dashboards, active.startsWith('d') ? 'own' : ''] as const);
  await page.goto('/');
  if (active.startsWith('d')) await expect(widgets(page)).toHaveCount(board.length);
  else await expect(widgets(page).first()).toBeVisible();
}

const widgets = (page: Page) => page.locator('[data-home-widget]');
const widget = (page: Page, type: string) => page.locator(`[data-home-widget="${type}"]`);
const switcher = (page: Page) => page.locator('button[aria-haspopup="menu"]:not([aria-label])').first();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const done = (page: Page) => button(page, 'Done');
const rowOf = (page: Page, name: string) => page.getByRole('menuitemradio', { name: new RegExp(`^${name}\\s*\\d`) });
const removeEvents = (page: Page) => widget(page, 'events').getByRole('button', { name: /^Remove / }).click();
const undo = (page: Page, message: string) => page.getByRole('status').filter({ hasText: message }).getByRole('button', { name: 'Undo' }).click();

async function menu(page: Page) {
  if (await page.getByRole('menu', { name: 'Dashboards' }).count() === 0) await switcher(page).click();
}
async function pick(page: Page, item: string | RegExp) {
  await menu(page);
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}
const edit = (page: Page) => pick(page, /^(Edit widgets|Customize a copy)$/);
async function openDashboard(page: Page, name: string) {
  await menu(page);
  await rowOf(page, name).click();
}
/** One of the actions under a dashboard's own row. */
async function act(page: Page, name: string, action: 'Rename' | 'Duplicate' | 'Delete') {
  await pick(page, `${name} options`);
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}
async function create(page: Page, name: string, start?: 'Blank') {
  await pick(page, 'New dashboard');
  const dialog = page.getByRole('dialog', { name: 'New dashboard' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name);
  if (start) await dialog.getByRole('radio', { name: start }).check();
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}
const confirmDelete = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();

test.use({ viewport: { width: 1600, height: 1100 } });

test.describe('editing a dashboard', () => {
  test('a dashboard that is not open can be edited from its row, and Cancel leaves it open', async ({ page }) => {
    await open(page);
    await openDashboard(page, 'Gallery');
    await menu(page);
    await expect(page.getByRole('menuitem', { name: 'Customize a copy', exact: true })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Backyard rig options' }).click();
    await expect(page.getByRole('menuitem', { name: 'Customize a copy', exact: true })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Edit widgets', exact: true })).toHaveCount(1);
    if (process.env.SHOT_DIR) await page.getByRole('menu').screenshot({ path: `${process.env.SHOT_DIR}/menu.png` });
    await page.getByRole('menuitem', { name: 'Edit widgets', exact: true }).click();
    await removeEvents(page);
    await button(page, 'Cancel').click();
    await expect(switcher(page)).toContainText('Backyard rig');
    await expect(widget(page, 'events')).toBeVisible();
  });

  test('Done saves your own dashboard', async ({ page }) => {
    await open(page);
    await edit(page);
    await removeEvents(page);
    await done(page).click();
    await expect(page.getByText('Saved Backyard rig')).toBeVisible();

    // Go away and come back: it opens as saved, not as it was before.
    await openDashboard(page, 'Gallery');
    await expect(widget(page, 'spotlight')).toBeVisible();
    await page.reload();
    await openDashboard(page, 'Backyard rig');
    await expect(widgets(page)).toHaveCount(2);
    await expect(widget(page, 'events')).toHaveCount(0);
  });

  test('Done with nothing changed just closes', async ({ page }) => {
    await open(page, { active: 'tonight' });
    await edit(page);
    await done(page).click();
    await expect(done(page)).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(switcher(page)).toHaveText('Tonight');
  });

  test('Cancel puts the board back, and Undo returns to editing', async ({ page }) => {
    await open(page);
    await edit(page);
    await removeEvents(page);
    await button(page, 'Cancel').click();
    await expect(widgets(page)).toHaveCount(3);
    await expect(switcher(page)).toHaveText('Backyard rig');
    await undo(page, 'Changes discarded');
    await expect(widgets(page)).toHaveCount(2);
    await expect(done(page)).toBeVisible();
    await done(page).click();
    await page.reload();
    await expect(widgets(page)).toHaveCount(2);
  });

  test('the menu is not there while editing', async ({ page }) => {
    await open(page);
    await edit(page);
    await expect(page.getByText('Backyard rig', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Backyard rig/ })).toHaveCount(0);
    for (const name of ['Add widget', 'Cancel', 'Done']) await expect(button(page, name)).toBeVisible();
  });

  test('Done on a changed built-in asks for a name, and Keep editing returns to it', async ({ page }) => {
    await open(page, { active: 'tonight' });
    await edit(page);
    await widget(page, 'moon').getByRole('button', { name: /^Remove / }).click();
    await done(page).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Tonight is built in and can’t be changed.');
    await dialog.getByRole('button', { name: 'Keep editing' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(widget(page, 'moon')).toHaveCount(0);

    await done(page).click();
    await expect(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('Tonight copy');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(switcher(page)).toHaveText('Tonight copy');
    await expect(widget(page, 'moon')).toHaveCount(0);
  });

  test('Done on a changed built-in with ten saved says why', async ({ page }) => {
    await open(page, { names: Array.from({ length: 10 }, (_, i) => `Board ${i + 1}`), active: 'tonight' });
    await edit(page);
    await widget(page, 'moon').getByRole('button', { name: /^Remove / }).click();
    await done(page).click();
    await expect(page.getByText('You already have 10 dashboards. Choose Cancel, then delete one to make room.')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(done(page)).toBeVisible();
    await button(page, 'Cancel').click();
    await expect(widget(page, 'moon')).toBeVisible();
    await expect(switcher(page)).toHaveText('Tonight');
  });

  test('Undo is gone after Done', async ({ page }) => {
    await open(page);
    await edit(page);
    await removeEvents(page);
    await expect(button(page, 'Undo')).toBeVisible();
    await done(page).click();
    await expect(button(page, 'Undo')).toHaveCount(0);
  });

  test('Add widget on an empty board starts editing', async ({ page }) => {
    await open(page, { board: [] });
    await button(page, 'Add widget').click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('li', { hasText: 'Moon' }).getByRole('button', { name: 'Add', exact: true }).click();
    await dialog.getByRole('button', { name: 'Done' }).click();
    await done(page).click();
    await page.reload();
    await expect(widgets(page)).toHaveCount(1);
    await expect(switcher(page)).toHaveText('Backyard rig');
  });

  test('leaving in the middle of editing a built-in keeps the work', async ({ page }) => {
    await open(page, { active: 'tonight' });
    await edit(page);
    await widget(page, 'moon').getByRole('button', { name: /^Remove / }).click();
    await expect(widget(page, 'moon')).toHaveCount(0);
    await page.reload();
    await expect(switcher(page)).toHaveText('Tonight copy');
    await expect(widget(page, 'forecast')).toBeVisible();
    await expect(widget(page, 'moon')).toHaveCount(0);
  });

  test('a preset fills an empty board that is being edited', async ({ page }) => {
    await open(page);
    await edit(page);
    for (const type of BOARD.map(row => row[0])) await widget(page, type).getByRole('button', { name: /^Remove / }).click();
    await button(page, 'Gallery').click();
    await expect(widget(page, 'spotlight')).toBeVisible();
    await expect(page.getByText('Backyard rig', { exact: true })).toBeVisible();
    await done(page).click();
    await expect(switcher(page)).toHaveText('Backyard rig');
  });
});

test.describe('a new dashboard', () => {
  test('New dashboard starts from a copy, in editing', async ({ page }) => {
    await open(page);
    await create(page, 'Balcony');
    await expect(widgets(page)).toHaveCount(3);
    await done(page).click();
    await page.reload();
    await expect(switcher(page)).toHaveText('Balcony');
    await expect(widgets(page)).toHaveCount(3);
  });

  test('New dashboard can start blank', async ({ page }) => {
    await open(page);
    await create(page, 'Balcony', 'Blank');
    await expect(page.getByRole('heading', { name: 'Build your board' })).toBeVisible();
    await button(page, 'Gallery').click();
    await expect(widget(page, 'spotlight')).toBeVisible();
    await expect(page.getByText('Balcony', { exact: true })).toBeVisible();
  });

  test('Cancel after New removes it', async ({ page }) => {
    await open(page);
    await create(page, 'Balcony', 'Blank');
    await button(page, 'Cancel').click();
    await expect(switcher(page)).toHaveText('Backyard rig');
    await expect(widgets(page)).toHaveCount(3);
    await menu(page);
    await expect(rowOf(page, 'Backyard rig')).toBeVisible();
    await expect(rowOf(page, 'Balcony')).toHaveCount(0);
  });

  test('New is offered to someone with no dashboards', async ({ page }) => {
    await mockHome(page);
    await page.goto('/');
    await switcher(page).click();
    await expect(page.getByRole('menu', { name: 'Dashboards' })).toContainText('My dashboards');
    await expect(page.getByRole('menuitem', { name: 'New dashboard' })).toBeEnabled();
  });
});

test.describe('your dashboards in the menu', () => {
  const names = ['Backyard rig', 'Dark site'];

  test('Rename a dashboard that is not open', async ({ page }) => {
    await open(page, { names });
    await act(page, 'Dark site', 'Rename');
    const dialog = page.getByRole('dialog');
    const name = dialog.getByRole('textbox', { name: 'Name' });
    await expect(name).toHaveValue('Dark site');
    await name.fill('backyard RIG');
    await expect(dialog.getByRole('alert')).toContainText('already have a dashboard with that name');
    await expect(dialog.getByRole('button', { name: 'Rename' })).toBeDisabled();
    await name.fill('   ');
    await expect(dialog.getByRole('button', { name: 'Rename' })).toBeDisabled();
    await name.fill('Balcony');
    await dialog.getByRole('button', { name: 'Rename' }).click();
    await expect(switcher(page)).toHaveText('Backyard rig');
    await page.reload();
    await expect(switcher(page)).toHaveText('Backyard rig');
    await menu(page);
    await expect(rowOf(page, 'Balcony')).toBeVisible();
    await expect(rowOf(page, 'Dark site')).toHaveCount(0);
  });

  test('Duplicate opens a copy', async ({ page }) => {
    await open(page);
    await act(page, 'Backyard rig', 'Duplicate');
    await expect(switcher(page)).toHaveText('Backyard rig copy');
    await expect(widgets(page)).toHaveCount(3);
    await expect(done(page)).toHaveCount(0);
  });

  test('Delete a dashboard that is not open', async ({ page }) => {
    await open(page, { names });
    await act(page, 'Dark site', 'Delete');
    await expect(page.getByRole('dialog')).not.toContainText('Tonight');
    await confirmDelete(page);
    await expect(switcher(page)).toHaveText('Backyard rig');
    await expect(widgets(page)).toHaveCount(3);
    await menu(page);
    await expect(rowOf(page, 'Dark site')).toHaveCount(0);
    await undo(page, 'Deleted Dark site');
    await menu(page);
    await expect(rowOf(page, 'Dark site')).toBeVisible();
  });

  test('Delete the open dashboard returns to Tonight', async ({ page }) => {
    await open(page);
    await act(page, 'Backyard rig', 'Delete');
    await confirmDelete(page);
    await expect(switcher(page)).toHaveText('Tonight');
    await expect(widget(page, 'forecast')).toBeVisible();
  });

  test('a rename is not lost to an Undo from before it', async ({ page }) => {
    await open(page, { names });
    await openDashboard(page, 'Dark site');
    await expect(button(page, 'Undo')).toBeVisible();
    await act(page, 'Backyard rig', 'Rename');
    await page.getByRole('dialog').getByRole('textbox', { name: 'Name' }).fill('Balcony');
    await page.getByRole('dialog').getByRole('button', { name: 'Rename' }).click();
    await expect(button(page, 'Undo')).toHaveCount(0);
  });

  test('at ten, New and Duplicate are off and say why', async ({ page }) => {
    await open(page, { names: Array.from({ length: 10 }, (_, i) => `Board ${i + 1}`) });
    await pick(page, 'Board 1 options');
    await expect(page.getByRole('menuitem', { name: 'New dashboard' })).toBeDisabled();
    await expect(page.getByRole('menuitem', { name: 'Duplicate' })).toBeDisabled();
    await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeEnabled();
    await expect(page.getByText('You can keep up to 10 dashboards. Delete one to save another.')).toBeVisible();
  });

  test('opening another dashboard can be undone', async ({ page }) => {
    await open(page);
    await openDashboard(page, 'Gallery');
    await expect(widget(page, 'spotlight')).toBeVisible();
    await undo(page, 'Opened Gallery');
    await expect(widgets(page)).toHaveCount(3);
    await expect(switcher(page)).toHaveText('Backyard rig');
  });

  test('a dashboard’s whole life, with a reload after every step', async ({ page }) => {
    test.slow();
    await mockHome(page);
    await page.goto('/');
    await expect(widget(page, 'forecast')).toBeVisible();
    const shipped = await widgets(page).count();

    /** What the menu lists as the user's own, the open dashboard and the widget count, before and after a reload. */
    const expectLeft = async (mine: string[], openName: string, count: number) => {
      for (const reload of [false, true]) {
        if (reload) await page.reload();
        await expect(switcher(page)).toHaveText(openName);
        await expect(widgets(page)).toHaveCount(count);
        await menu(page);
        await expect(page.getByRole('menuitem', { name: / options$/ })).toHaveCount(mine.length);
        for (const name of mine) await expect(rowOf(page, name)).toBeVisible();
        await expect(page.getByRole('menuitemradio', { checked: true })).toContainText(openName);
        await page.keyboard.press('Escape');
      }
    };

    await create(page, 'Balcony');
    await done(page).click();
    await expectLeft(['Balcony'], 'Balcony', shipped);

    await edit(page);
    await widget(page, 'moon').getByRole('button', { name: /^Remove / }).click();
    await done(page).click();
    await expectLeft(['Balcony'], 'Balcony', shipped - 1);

    await act(page, 'Balcony', 'Rename');
    await page.getByRole('dialog').getByRole('textbox', { name: 'Name' }).fill('Roof');
    await page.getByRole('dialog').getByRole('button', { name: 'Rename' }).click();
    await expectLeft(['Roof'], 'Roof', shipped - 1);

    await act(page, 'Roof', 'Duplicate');
    await expectLeft(['Roof', 'Roof copy'], 'Roof copy', shipped - 1);

    await act(page, 'Roof copy', 'Delete');
    await confirmDelete(page);
    await expectLeft(['Roof'], 'Tonight', shipped);

    await act(page, 'Roof', 'Delete');
    await confirmDelete(page);
    await expectLeft([], 'Tonight', shipped);
  });

  test('row actions work from the keyboard', async ({ page }) => {
    await open(page);
    await switcher(page).focus();
    await page.keyboard.press('Enter');
    // The open dashboard's row has the focus; its options are next, and what they open comes after them.
    await expect(rowOf(page, 'Backyard rig')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Backyard rig options' })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Edit widgets' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Rename dashboard' })).toBeVisible();
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('holding a widget starts editing, Cancel ends it, and the bar fits', async ({ page }) => {
    await open(page);
    const box = (await widget(page, 'moon').boundingBox())!;
    const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height - 20, pointerType: 'touch', bubbles: true };
    await widget(page, 'moon').dispatchEvent('pointerdown', at);
    await expect(done(page)).toBeVisible();
    await widget(page, 'moon').dispatchEvent('pointerup', at);
    for (const name of ['Add widget', 'Cancel', 'Done']) {
      const b = (await button(page, name).boundingBox())!;
      expect(b.x + b.width, name).toBeLessThanOrEqual(390);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await button(page, 'Cancel').click();
    await expect(done(page)).toHaveCount(0);
    await expect(switcher(page)).toHaveText('Backyard rig');
  });
});
