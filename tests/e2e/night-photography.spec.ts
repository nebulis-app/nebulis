/**
 * Night mode's only real promise is that nothing on screen can wreck dark
 * adaptation. The chrome was always red; photography was merely dimmed and
 * desaturated, so a blue-green nebula stayed blue-green. These tests put a
 * deliberately blue frame through the theme and read the rendered pixels back,
 * so a later palette tweak cannot quietly let colour back in.
 */
import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';
import { mockAllRoutes } from './fixtures/mocks';

/** A flat blue frame: nothing in it may survive as blue in night mode. */
async function blueFrame(): Promise<Buffer> {
  return sharp({
    create: { width: 240, height: 180, channels: 3, background: { r: 24, g: 110, b: 226 } },
  }).jpeg().toBuffer();
}

async function renderedFrame(page: Page, selector: string) {
  const image = page.locator(selector).first();
  await expect(image).toBeVisible();
  await image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0
    ? undefined
    : new Promise<void>(res => { el.addEventListener('load', () => res(), { once: true }); }));
  await page.waitForTimeout(300);
  const png = await image.screenshot();
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  let red = 0;
  let green = 0;
  let blue = 0;
  let n = 0;
  let redDominant = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    // Ignore near-black sky: it carries no hue either way.
    if (0.2126 * r + 0.7152 * g + 0.0722 * b < 12) continue;
    red += r; green += g; blue += b; n += 1;
    if (r > g * 1.15 && r > b * 1.15) redDominant += 1;
  }
  return { red: red / n, green: green / n, blue: blue / n, redShare: redDominant / n, n };
}

/** The filter the theme applies to a fresh image, independent of which object imagery loaded. */
async function imageFilter(page: Page): Promise<string> {
  return page.evaluate(() => new Promise<string>(resolve => {
    const img = document.createElement('img');
    img.alt = '';
    img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    img.style.cssText = 'position:fixed;left:-10px;top:-10px;width:1px;height:1px;opacity:0;';
    document.body.appendChild(img);
    const read = () => {
      const filter = getComputedStyle(img).filter;
      img.remove();
      resolve(filter);
    };
    if (img.complete) read(); else img.addEventListener('load', read, { once: true });
  }));
}

test.describe('Night mode photography', () => {
  test.beforeEach(async ({ page }) => {
    const frame = await blueFrame();
    await page.addInitScript(() => localStorage.setItem('nebulis-theme', 'night'));
    await mockAllRoutes(page);
    await page.route('**/thumbnail**', r =>
      r.fulfill({ status: 200, contentType: 'image/jpeg', body: frame }));
  });

  test('a blue library frame is rendered red, not merely dimmed', async ({ page }) => {
    await page.goto('/library');
    const stats = await renderedFrame(page, 'a[href^="/object/"] img');
    expect(stats.n).toBeGreaterThan(100);
    // Every meaningful pixel sits in the red ladder...
    expect(stats.redShare).toBeGreaterThan(0.97);
    // ...and the frame as a whole is red, not amber-grey.
    expect(stats.red).toBeGreaterThan(stats.green * 1.6);
    expect(stats.red).toBeGreaterThan(stats.blue * 2.5);
  });

  test('hovering a tile does not re-tint or move it', async ({ page }) => {
    // Brightening every tile the pointer crossed read as a green/yellow flash,
    // and the gallery's 5% hover zoom slid the photograph under the cursor,
    // which through the red ladder reads as another change of shade. Hover
    // feedback is the card's border and lift, not the image.
    await page.goto('/library/gallery?type=all');
    const card = page.locator('.grid > div').first();
    const image = card.locator('img').first();
    await expect(card).toBeVisible();
    await page.waitForTimeout(300);
    const read = () => image.evaluate(el => {
      const s = getComputedStyle(el);
      return { filter: s.filter, scale: s.scale };
    });
    const atRest = await read();
    await card.hover();
    await page.waitForTimeout(400);
    const hovered = await read();
    expect(hovered).toEqual(atRest);
    expect(hovered.scale).toBe('1');
  });

  test('the object page can reveal the frame’s real colors, and restores red light on leave', async ({ page }) => {
    await page.goto('/object/M42');
    const reveal = page.getByRole('button', { name: 'Reveal color' });
    await expect(reveal).toBeVisible();
    await reveal.click();
    await expect(page.locator('html')).toHaveClass(/reveal-colour/);
    expect(await imageFilter(page)).toBe('none');

    await page.getByRole('button', { name: 'Red light' }).click();
    await expect(page.locator('html')).not.toHaveClass(/reveal-colour/);
    expect(await imageFilter(page)).toContain('sepia');

    // The escape hatch belongs to the page, not the session.
    await page.getByRole('button', { name: 'Reveal color' }).click();
    await expect(page.locator('html')).toHaveClass(/reveal-colour/);
    await page.getByRole('link', { name: 'Library', exact: true }).first().click();
    await expect(page.locator('html')).not.toHaveClass(/reveal-colour/);
  });
});
