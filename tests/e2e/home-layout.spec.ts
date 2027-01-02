/**
 * Every widget at every size it offers, on a desktop, a tablet and a phone. No screenshots: it asks the browser whether tiles
 * overlap, whether anything runs off the board and whether any control is cut off. The sizes come from the widget registry,
 * so a new widget or a new size is covered without touching this file.
 */
import { test, expect, type Page } from '@playwright/test';
import { MOCK, json, ok } from './fixtures/mocks';
import { mockHome } from './fixtures/home';

type Placed = { type: string; size: { w: number; h: number } };

async function registry(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/components/home/homeWidgets.ts';
    const mod = await import(/* @vite-ignore */ path) as { HOME_WIDGET_LIST: { type: string; sizes: { w: number; h: number }[]; defaultSize: { w: number; h: number } }[] };
    return mod.HOME_WIDGET_LIST.map(({ type, sizes, defaultSize }) => ({ type, sizes, defaultSize }));
  });
}

async function show(page: Page, layout: Placed[]) {
  await page.evaluate(value => sessionStorage.setItem('home-layout-under-test', value), JSON.stringify(layout));
  await page.reload();
  await expect(page.locator('[data-home-widget]')).toHaveCount(layout.length);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.home-board .animate-pulse.h-2')).toHaveCount(0);
  await page.waitForTimeout(300);
}

/** Everything wrong with the board as drawn, in words. */
async function problems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const slack = 2;
    const board = document.querySelector('.home-board')!.getBoundingClientRect();
    const cards = [...document.querySelectorAll<HTMLElement>('[data-home-widget]')].map(el => ({ el, type: el.dataset.homeWidget!, r: el.getBoundingClientRect() }));
    for (const [i, a] of cards.entries()) {
      if (a.r.width < 40 || a.r.height < 30) out.push(`${a.type} collapsed to ${Math.round(a.r.width)}x${Math.round(a.r.height)}`);
      if (a.r.left < board.left - slack || a.r.right > board.right + slack) out.push(`${a.type} runs off the board`);
      for (const b of cards.slice(i + 1)) {
        const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (x > slack && y > slack) out.push(`${a.type} overlaps ${b.type}`);
      }
      for (const control of a.el.querySelectorAll<HTMLElement>('button, a[href]')) {
        const c = control.getBoundingClientRect();
        if (!c.width || !c.height) continue;
        // Inside something that scrolls, being out of view is not being cut off.
        let scrolls = false;
        for (let p = control.parentElement; p && p !== a.el; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (/auto|scroll/.test(s.overflowX + s.overflowY)) { scrolls = true; break; }
        }
        if (scrolls) continue;
        const cut = Math.max(a.r.left - c.left, c.right - a.r.right, a.r.top - c.top, c.bottom - a.r.bottom);
        if (cut > slack) {
          const name = control.getAttribute('aria-label') || control.textContent?.trim().slice(0, 50) || control.tagName;
          out.push(`${a.type}: "${name}" is cut off by ${Math.round(cut)}px`);
        }
      }
    }
    const spill = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (spill > slack) out.push(`the page scrolls sideways by ${spill}px`);
    return out;
  });
}

const SCREENS = [
  { name: 'desktop, 12 columns', viewport: { width: 1600, height: 1200 }, everySize: true },
  { name: 'tablet, 8 columns', viewport: { width: 1200, height: 1200 }, everySize: true },
  // A phone draws every widget at its default size, whatever was saved.
  { name: 'phone, 1 column', viewport: { width: 390, height: 900 }, everySize: false },
];

for (const screen of SCREENS) {
  test.describe(screen.name, () => {
    test.use({ viewport: screen.viewport });

    for (const editing of [false, true]) {
      test(`every widget fits${editing ? ' while editing' : ''}`, async ({ page }) => {
        test.setTimeout(180_000);
        await mockHome(page);
        await page.route('**/api/telescopes/status/all', r => r.fulfill(json(ok([{ ...MOCK.allTelescopeStatusList[0], kind: 'seestar-s50', online: true }]))));
        await page.route(/\/api\/(v1\/)?telescopes\/scope-1\/(?!trends)/, r => r.fulfill(json(ok({}))));
        await page.route(/\/api\/(v1\/)?telescopes\/scope-1\/trends/, r => r.fulfill(json(ok({ telescopeId: 'scope-1', configs: [], nights: [], focus: { points: [], fits: [] }, maintenance: [] }))));
        await page.addInitScript(() => {
          const layout = sessionStorage.getItem('home-layout-under-test');
          if (layout) localStorage.setItem('nebulis-home-layout-v2', layout);
        });
        await page.goto('/');
        const widgets = await registry(page);
        expect(widgets.length).toBeGreaterThan(15);

        const rounds = screen.everySize ? Math.max(...widgets.map(w => w.sizes.length)) : 1;
        const found: string[] = [];
        for (let round = 0; round < rounds; round++) {
          // Round n has every widget that offers an nth size, at that size.
          const layout = screen.everySize
            ? widgets.filter(w => w.sizes[round]).map(w => ({ type: w.type, size: w.sizes[round] }))
            : widgets.map(w => ({ type: w.type, size: w.defaultSize }));
          await show(page, layout);
          if (editing) {
            await page.locator('button[aria-haspopup="menu"]:not([aria-label])').first().click();
            await page.getByRole('menuitem', { name: /^(Edit widgets|Customize a copy)$/ }).click();
            await page.waitForTimeout(200);
          }
          for (const problem of await problems(page)) {
            const size = layout.find(w => problem.startsWith(w.type))?.size;
            found.push(size && screen.everySize ? `${problem}  [at ${size.w}x${size.h}]` : problem);
          }
        }
        expect(found, found.join('\n')).toEqual([]);
      });
    }
  });
}
