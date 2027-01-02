/**
 * Arranging the Home board: every way to move, resize and remove a widget, and what each leaves behind after a reload.
 * The math behind snapping and packing is unit tested in tests/frontend/homeWidgets.test.ts; these check the controls.
 */
import { test, expect, type Page } from '@playwright/test';
import { mockHome } from './fixtures/home';

type Placed = [type: string, w: number, h: number];

/** Four tiles of one size, so they sit in a single row and a move is easy to read. */
const ROW: Placed[] = [['moon', 3, 2], ['events', 3, 2], ['catalog', 3, 2], ['processing', 3, 2]];

async function open(page: Page, board: Placed[]) {
  await mockHome(page);
  // Once per tab: a reload has to see what the page saved, not this again.
  await page.addInitScript(layout => {
    if (sessionStorage.getItem('home-seeded')) return;
    sessionStorage.setItem('home-seeded', '1');
    localStorage.setItem('nebulis-home-layout-v2', layout);
  }, JSON.stringify(board.map(([type, w, h]) => ({ type, size: { w, h } }))));
  await page.goto('/');
  await expect(page.locator('[data-home-widget]')).toHaveCount(board.length);
}

async function edit(page: Page) {
  await page.locator('button[aria-haspopup="menu"]:not([aria-label])').first().click();
  await page.getByRole('menuitem', { name: /^(Edit widgets|Customize a copy)$/ }).click();
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
}

const widget = (page: Page, type: string) => page.locator(`[data-home-widget="${type}"]`);
const order = (page: Page) => page.locator('[data-home-widget]').evaluateAll(els => els.map(e => e.getAttribute('data-home-widget')));
const sizeOf = (page: Page, type: string) => page.evaluate(t => {
  const layout = JSON.parse(localStorage.getItem('nebulis-home-layout-v2') ?? '[]') as { type: string; size: { w: number; h: number } }[];
  const found = layout.find(w => w.type === t);
  return found ? `${found.size.w}x${found.size.h}` : null;
}, type);

async function expectOrder(page: Page, types: string[]) {
  await expect.poll(() => order(page)).toEqual(types);
  await page.reload();
  await expect.poll(() => order(page)).toEqual(types);
}

async function expectSize(page: Page, type: string, size: string) {
  await expect.poll(() => sizeOf(page, type)).toBe(size);
  await page.reload();
  await expect(widget(page, type)).toBeVisible();
  expect(await sizeOf(page, type)).toBe(size);
}

async function menu(page: Page, type: string) {
  await widget(page, type).locator('header').getByRole('button', { name: / options$/ }).click();
  return widget(page, type).getByRole('menu');
}

test.use({ viewport: { width: 1600, height: 1100 } });

test.describe('moving widgets', () => {
  async function dragTo(page: Page, type: string, x: number, y: number) {
    const handle = widget(page, type).getByRole('button', { name: /^Drag / });
    const from = (await handle.boundingBox())!;
    const fx = from.x + from.width / 2, fy = from.y + from.height / 2;
    await page.mouse.move(fx, fy);
    await page.mouse.down();
    await page.mouse.move(fx + 12, fy, { steps: 4 });
    await expect(page.locator('[data-drag-chip]')).toBeVisible();
    await page.mouse.move(x, y, { steps: 25 });
    await page.waitForTimeout(250);
  }

  test('dragging onto a later widget takes its place, and it sticks', async ({ page }) => {
    await open(page, ROW);
    await edit(page);
    const to = (await widget(page, 'events').boundingBox())!;
    await dragTo(page, 'moon', to.x + to.width / 2, to.y + to.height / 2);
    await page.mouse.up();
    await expectOrder(page, ['events', 'moon', 'catalog', 'processing']);
  });

  test('dragging onto an earlier widget takes its place', async ({ page }) => {
    await open(page, ROW);
    await edit(page);
    const to = (await widget(page, 'events').boundingBox())!;
    await dragTo(page, 'catalog', to.x + to.width / 2, to.y + to.height / 2);
    await page.mouse.up();
    await expectOrder(page, ['moon', 'catalog', 'events', 'processing']);
  });

  test('Escape in the middle of a drag puts everything back', async ({ page }) => {
    await open(page, ROW);
    await edit(page);
    const to = (await widget(page, 'events').boundingBox())!;
    await dragTo(page, 'moon', to.x + to.width / 2, to.y + to.height / 2);
    await expect.poll(() => order(page)).toEqual(['events', 'moon', 'catalog', 'processing']);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expectOrder(page, ROW.map(w => w[0]));
  });

  test('dropping into a gap too narrow for the widget shrinks it to fit, with Undo', async ({ page }) => {
    await open(page, [['forecast', 9, 2], ['events', 6, 2], ['catalog', 6, 2]]);
    await edit(page);
    const top = (await widget(page, 'forecast').boundingBox())!;
    await dragTo(page, 'catalog', top.x + top.width + top.width / 9 * 1.5, top.y + top.height / 2);
    await page.mouse.up();
    await expect.poll(() => sizeOf(page, 'catalog')).toBe('3x2');
    await expect(page.getByText('Catalog progress resized to 3×2')).toBeVisible();
    const moved = (await widget(page, 'catalog').boundingBox())!;
    expect(Math.abs(moved.y - top.y)).toBeLessThan(3);
    expect(moved.x).toBeGreaterThan(top.x + top.width);

    // dnd-kit swallows clicks for 50ms after a drop. A person is never that quick.
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => sizeOf(page, 'catalog')).toBe('6x2');
    expect(await order(page)).toEqual(['forecast', 'events', 'catalog']);
  });

  test('the drag handle works from the keyboard', async ({ page }) => {
    await open(page, ROW);
    await edit(page);
    await widget(page, 'moon').getByRole('button', { name: /^Drag / }).focus();
    await page.keyboard.press('Space');
    await expect(page.locator('[data-drag-chip]')).toBeVisible();
    // dnd-kit starts listening for the arrows a tick after the drag begins.
    await page.waitForTimeout(100);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => order(page)).toEqual(['events', 'moon', 'catalog', 'processing']);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => order(page)).toEqual(['events', 'catalog', 'moon', 'processing']);
    await page.keyboard.press('Space');
    await expectOrder(page, ['events', 'catalog', 'moon', 'processing']);
  });

  test('Move later and Move earlier in the widget menu', async ({ page }) => {
    await open(page, ROW);
    await edit(page);
    await (await menu(page, 'moon')).getByRole('menuitem', { name: 'Move later' }).click();
    await expect.poll(() => order(page)).toEqual(['events', 'moon', 'catalog', 'processing']);
    await (await menu(page, 'processing')).getByRole('menuitem', { name: 'Move earlier' }).click();
    await expectOrder(page, ['events', 'moon', 'processing', 'catalog']);
  });

  test('moving past either end does nothing', async ({ page }) => {
    await open(page, ROW);
    await edit(page);
    await (await menu(page, 'moon')).getByRole('menuitem', { name: 'Move earlier' }).click();
    await (await menu(page, 'processing')).getByRole('menuitem', { name: 'Move later' }).click();
    await expectOrder(page, ROW.map(w => w[0]));
  });
});

test.describe('resizing widgets', () => {
  async function pull(page: Page, handle: 'x' | 'y' | 'both', columns: number, rows: number) {
    const card = (await widget(page, 'events').boundingBox())!;
    const grip = (await widget(page, 'events').locator(`[data-resize="${handle}"]`).boundingBox())!;
    const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    // events starts 3 columns by 2 rows, so a third of its width is a column and half its height a row.
    await page.mouse.move(x + columns * card.width / 3, y + rows * card.height / 2, { steps: 15 });
    await expect(page.locator('[data-resize-preview]')).toBeVisible();
  }

  test.beforeEach(async ({ page }) => {
    await open(page, [['events', 3, 2]]);
  });

  test('there are no resize handles until you are editing', async ({ page }) => {
    await expect(page.locator('[data-resize]')).toHaveCount(0);
    await edit(page);
    await expect(page.locator('[data-resize]')).toHaveCount(3);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.locator('[data-resize]')).toHaveCount(0);
  });

  test('the right edge changes the width only', async ({ page }) => {
    await edit(page);
    await pull(page, 'x', 3, 1);
    await page.mouse.up();
    await expectSize(page, 'events', '6x2');
  });

  test('the bottom edge changes the height only', async ({ page }) => {
    await edit(page);
    await pull(page, 'y', 2, -1);
    await page.mouse.up();
    await expectSize(page, 'events', '3x1');
  });

  test('the corner changes both', async ({ page }) => {
    await edit(page);
    await pull(page, 'both', -1, -1);
    await page.mouse.up();
    await expectSize(page, 'events', '2x1');
  });

  test('nothing changes until the pointer is let go', async ({ page }) => {
    await edit(page);
    await pull(page, 'x', 3, 0);
    await expect(page.locator('[data-resize-preview]')).toContainText('6×2');
    expect(await sizeOf(page, 'events')).toBe('3x2');
    await page.mouse.up();
    await expect.poll(() => sizeOf(page, 'events')).toBe('6x2');
    await expect(page.locator('[data-resize-preview]')).toHaveCount(0);
  });

  test('Escape in the middle of a resize cancels it', async ({ page }) => {
    await edit(page);
    await pull(page, 'x', 3, 0);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-resize-preview]')).toHaveCount(0);
    await page.mouse.up();
    await expectSize(page, 'events', '3x2');
  });

  test('the menu lists the sizes, marks the current one and applies another', async ({ page }) => {
    await edit(page);
    const list = await menu(page, 'events');
    await expect(list.getByRole('menuitemradio')).toHaveCount(6);
    await expect(list.getByRole('menuitemradio', { checked: true })).toHaveText(/3 × 2/);
    await list.getByRole('menuitemradio', { name: '4 × 2' }).hover();
    await expect(page.locator('[data-resize-preview]')).toContainText('4×2');
    await list.getByRole('menuitemradio', { name: '4 × 2' }).click();
    await expect(page.locator('[data-resize-preview]')).toHaveCount(0);
    await expectSize(page, 'events', '4x2');
  });

  test('closing the menu with Escape takes the preview with it', async ({ page }) => {
    await edit(page);
    const list = await menu(page, 'events');
    await list.getByRole('menuitemradio', { name: '6 × 2' }).hover();
    await expect(page.locator('[data-resize-preview]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(page.locator('[data-resize-preview]')).toHaveCount(0);
    expect(await sizeOf(page, 'events')).toBe('3x2');
  });

  test('arrow keys on the corner step through the sizes and stop at the ends', async ({ page }) => {
    await edit(page);
    const corner = widget(page, 'events').getByRole('button', { name: /^Resize / });
    await corner.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => sizeOf(page, 'events')).toBe('4x2');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => sizeOf(page, 'events')).toBe('6x2');
    await page.keyboard.press('ArrowRight');
    expect(await sizeOf(page, 'events')).toBe('6x2');
    for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowLeft');
    await expectSize(page, 'events', '2x1');
  });
});

test.describe('removing widgets', () => {
  test('Remove widget in the menu, and it stays gone', async ({ page }) => {
    await open(page, ROW);
    await edit(page);
    await (await menu(page, 'events')).getByRole('menuitem', { name: 'Remove widget' }).click();
    await expectOrder(page, ['moon', 'catalog', 'processing']);
  });

  test('the X, and it stays gone', async ({ page }) => {
    await open(page, ROW);
    await edit(page);
    await widget(page, 'catalog').getByRole('button', { name: 'Remove Catalog progress' }).click();
    await expectOrder(page, ['moon', 'events', 'processing']);
  });

  test('a two-column widget has no X but can still be removed', async ({ page }) => {
    await open(page, [['events', 2, 2], ['moon', 3, 2]]);
    await edit(page);
    await expect(widget(page, 'events').getByRole('button', { name: /^Remove / })).toHaveCount(0);
    await (await menu(page, 'events')).getByRole('menuitem', { name: 'Remove widget' }).click();
    await expectOrder(page, ['moon']);
  });

  test('Undo puts it back where it was', async ({ page }) => {
    await open(page, ROW);
    await edit(page);
    await widget(page, 'events').getByRole('button', { name: /^Remove / }).click();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expectOrder(page, ROW.map(w => w[0]));
  });

  test('removing the last one leaves a way to start again', async ({ page }) => {
    await open(page, [['moon', 3, 2]]);
    await edit(page);
    await widget(page, 'moon').getByRole('button', { name: /^Remove / }).click();
    await expect(page.getByRole('heading', { name: 'Build your board' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Build your board' })).toBeVisible();
    await page.getByRole('button', { name: 'Gallery', exact: true }).click();
    await expect(widget(page, 'spotlight')).toBeVisible();
  });
});
