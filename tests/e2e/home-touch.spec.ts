/** Home on a touch screen: holding a widget opens edit mode, and the finger coming up must not follow the link under it. */
import { test, expect, type Page } from '@playwright/test';
import { mockHome } from './fixtures/home';

test.use({ viewport: { width: 390, height: 900 }, hasTouch: true, isMobile: true });

async function open(page: Page) {
  await mockHome(page);
  await page.addInitScript(() => {
    localStorage.setItem('nebulis-home-layout-v2', JSON.stringify([{ type: 'spotlight', size: { w: 6, h: 3 } }]));
  });
  await page.goto('/');
  const link = page.locator('[data-home-widget="spotlight"] a[href^="/"]').first();
  await expect(link).toBeVisible();
  await link.scrollIntoViewIfNeeded();
  return link;
}

/** A real touch (touch events, pointer events with pointerType "touch", then the click), held for `ms`. */
async function touch(page: Page, x: number, y: number, ms: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function pointOn(link: Awaited<ReturnType<typeof open>>) {
  const box = (await link.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const editing = (page: Page) => page.getByRole('button', { name: 'Done', exact: true });

test.describe('Home on a touch screen', () => {
  // The control for the test below: without it, "did not navigate" would pass on a link that does nothing.
  test('a quick tap on a widget link follows it', async ({ page }) => {
    const link = await open(page);
    const href = await link.getAttribute('href');
    const { x, y } = await pointOn(link);
    await touch(page, x, y, 60);
    await expect(page).toHaveURL(new URL(href!, page.url()).href);
  });

  test('a long press on the same link opens edit mode and stays on Home', async ({ page }) => {
    const link = await open(page);
    const { x, y } = await pointOn(link);
    await expect(editing(page)).toHaveCount(0);
    await touch(page, x, y, 800);
    await expect(editing(page)).toBeVisible();
    await page.waitForTimeout(500);
    expect(new URL(page.url()).pathname).toBe('/');
  });
});
