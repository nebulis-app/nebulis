/**
 * Design rules for selection looks: a control's look follows what it does, on every page. These read the
 * rendered colors, because a class that looks right in the source can be repainted by a theme.
 */
import { test, expect, type Page, type Locator } from '@playwright/test';
import { mockAllRoutes, mockWishlist, json, ok } from './fixtures/mocks';

const THEMES = ['dark', 'dark-classic', 'light', 'space', 'night'] as const;

async function open(page: Page, theme: string, path: string) {
  await mockAllRoutes(page);
  await page.addInitScript(t => localStorage.setItem('nebulis-theme', t), theme === 'dark' ? 'dark-neutral' : theme);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
}

/** Resolves any CSS color through a canvas, so oklab and color-mix compare as plain sRGB. */
async function paint(target: Locator): Promise<{ ink: number[]; fill: number[]; under: number[]; underline: number[] }> {
  return target.evaluate(el => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const x = cv.getContext('2d', { willReadFrequently: true })!;
    const rgba = (css: string) => { x.clearRect(0, 0, 1, 1); x.fillStyle = css; x.fillRect(0, 0, 1, 1); return Array.from(x.getImageData(0, 0, 1, 1).data); };
    // What the element's own fill sits on: every ancestor's fill, composited from the page up.
    const chain: Element[] = [];
    for (let n = el.parentElement; n; n = n.parentElement) chain.unshift(n);
    const over = (top: number[], base: number[]) => base.map((b, i) => Math.round(top[i] * (top[3] / 255) + b * (1 - top[3] / 255)));
    let under = [255, 255, 255];
    for (const n of chain) under = over(rgba(getComputedStyle(n).backgroundColor), under);
    const s = getComputedStyle(el);
    return {
      ink: rgba(s.color).slice(0, 3),
      fill: rgba(s.backgroundColor),
      under,
      underline: rgba(s.borderBottomColor).slice(0, 3),
    };
  });
}

const lum = (c: number[]) => {
  const [r, g, b] = c.map(v => { const n = v / 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (p: { ink: number[]; fill: number[]; under: number[] }) => {
  const a = p.fill[3] / 255;
  const bg = p.under.map((u, i) => Math.round(p.fill[i] * a + u * (1 - a)));
  const [hi, lo] = [lum(p.ink), lum(bg)].sort((m, n) => n - m);
  return (hi + 0.05) / (lo + 0.05);
};

const TAB_INK: Record<string, number[]> = { dark: [251, 191, 36], 'dark-classic': [251, 191, 36], light: [125, 74, 0], space: [167, 139, 250], night: [238, 66, 66] };

for (const theme of THEMES) {
  test(`${theme}: the active underline tab uses the amber text color, text and rule alike`, async ({ page }) => {
    await open(page, theme, '/explore');
    const tab = page.getByRole('tab', { name: 'Discover' });
    await expect.poll(async () => (await paint(tab)).ink).toEqual(TAB_INK[theme]);
    expect((await paint(tab)).underline).toEqual(TAB_INK[theme]);
  });

  test(`${theme}: a filter that is on is a readable tint, never a solid amber fill`, async ({ page }) => {
    await open(page, theme, '/library/gallery?type=all');
    await page.getByRole('button', { name: 'Favorites', exact: true }).click();
    const button = page.getByRole('button', { name: 'Favorites', exact: true });
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.move(2, 600);
    await expect.poll(async () => (await paint(button)).fill[3]).toBeLessThan(90);
    // Night is a deliberately dim red ladder, held to a lower bar than the others.
    expect(contrast(await paint(button))).toBeGreaterThan(theme === 'night' ? 2.5 : 4.5);
  });
}

test('choices inside a View popover are neutral, because View arranges and does not narrow', async ({ page }) => {
  await open(page, 'dark', '/library');
  await page.getByRole('button', { name: 'View', exact: true }).click();
  const grid = page.getByRole('button', { name: 'Grid', exact: true });
  await expect(grid).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await paint(grid)).fill).toEqual([242, 242, 244, 255]);
});

test('a wishlist has one View button for layout and order, and its choices are neutral', async ({ page }) => {
  await mockAllRoutes(page);
  await mockWishlist(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/explore?tab=wishlist');
  await expect(page.getByRole('button', { name: /^Sort/ })).toHaveCount(0);
  await expect(page.locator('select')).toHaveCount(0);
  const view = page.getByRole('button', { name: 'View options' });
  await expect(view).toHaveText('View');
  await view.click();
  await expect(page.getByRole('menuitemradio', { name: 'Priority' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('menuitemradio', { name: 'Cards' })).toHaveAttribute('aria-checked', 'true');
});

test('a target card is solid, with uppercase stat labels and Space Grotesk values', async ({ page }) => {
  await mockAllRoutes(page);
  await page.route('**/api/explore/browse**', r => r.fulfill(json(ok({ locationSet: true, total: 1, results: [{
    id: 'M31', name: 'Andromeda Galaxy', designation: 'M31', aliases: [], type: 'Galaxy', typeCode: 'G', category: 'galaxies',
    constellation: 'Andromeda', magnitude: 3.4, majorAxisArcmin: 190, ra: 0.7, dec: 41, thumbUrl: '', showpiece: 90, isShowpiece: true,
    visibility: { kind: 'tonight', maxAlt: 80, bestFrom: 'Jul', bestTo: 'Dec', tonightMaxAlt: 80 }, tonightScore: 0.8,
    isInWishlist: false, isImaged: false, libraryObjectId: null,
  }] }))));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/explore/galaxies');
  const label = page.getByText('Max alt', { exact: true });
  await expect(label).toBeVisible();
  expect(await label.evaluate(e => getComputedStyle(e).textTransform)).toBe('uppercase');
  const value = label.locator('xpath=following-sibling::*[1]');
  expect(await value.evaluate(e => getComputedStyle(e).fontFamily)).toContain('Space Grotesk');
  const card = label.locator('xpath=ancestor::div[contains(@class,"group")][1]');
  expect((await paint(card)).fill[3]).toBe(255);
});

