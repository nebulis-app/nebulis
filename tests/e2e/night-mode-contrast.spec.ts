/**
 * Night mode has to stay red and dim, but still be readable: 4.5:1 for what people read or press (headings, buttons,
 * links, fields, text of 15px and up), 3:1 for labels and notes. Measured on the rendered page, so a new color or an
 * opacity that drops below the floor fails here.
 */
import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes } from './fixtures/mocks';

const PAGES = ['/', '/library', '/observations', '/planner', '/forecast', '/settings', '/settings?tab=hardware', '/storage', '/catalogs', '/object/M42'];

interface Reading { text: string; ratio: number; floor: number; cls: string }

async function readings(page: Page): Promise<Reading[]> {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const cache = new Map<string, number[]>();
    const rgba = (css: string): number[] => {
      const known = cache.get(css);
      if (known) return known;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const value = Array.from(ctx.getImageData(0, 0, 1, 1).data);
      cache.set(css, value);
      return value;
    };
    const over = (top: number[], base: number[], alpha = top[3] / 255) => base.map((b, i) => top[i] * alpha + b * (1 - alpha));
    const luminance = (c: number[]) => c.slice(0, 3)
      .map(v => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

    const out: { text: string; ratio: number; floor: number; cls: string }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? '';
      const el = node.parentElement;
      // Punctuation between two words is decoration.
      if (!el || !/[\p{L}\p{N}]/u.test(text) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (el.closest('option, [disabled], [aria-disabled="true"], .sr-only, .leaflet-container')) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      const chain: Element[] = [];
      for (let n: Element | null = el; n; n = n.parentElement) chain.unshift(n);
      let bg = [0, 0, 0, 255];
      let opacity = 1;
      let measurable = true;
      for (const n of chain) {
        const s = getComputedStyle(n);
        // Text over a picture or a gradient cannot be measured this way.
        if (s.backgroundImage !== 'none' || (n !== el && s.position === 'absolute')) measurable = false;
        opacity *= Number(s.opacity);
        bg = over(rgba(s.backgroundColor), bg);
      }
      if (!measurable) continue;
      const svg = el.closest('svg') !== null;
      const color = rgba(svg ? getComputedStyle(el).fill : getComputedStyle(el).color);
      const fg = over(color, bg, (color[3] / 255) * opacity);
      const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
      // A whole card can be one link; only the text that makes up most of a control is what people press.
      const control = el.closest('button, a, h1, h2, h3');
      const size = parseFloat(getComputedStyle(el).fontSize);
      const isCount = /^[\d\s/.,]+$/.test(text);
      // From 24px on, 3:1 is enough (WCAG's rule for large text).
      const important = !svg && size < 24 && !isCount && (size >= 15 || (control !== null && text.length >= (control.textContent?.trim().length ?? 0) * 0.6));
      out.push({ text: text.slice(0, 40), ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100, floor: important ? 4.5 : 3, cls: (el.getAttribute('class') ?? '').slice(0, 160) });
    }
    return out;
  });
}

test.describe('Night mode contrast', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('nebulis-theme', 'night'));
    await mockAllRoutes(page);
  });

  for (const path of PAGES) {
    test(`${path}: all text can be read`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('main')).toBeVisible();
      await expect(page.locator('html')).toHaveClass(/night/);
      // More than the nav bar: the page itself has loaded.
      await expect.poll(async () => (await readings(page)).length).toBeGreaterThan(20);
      await page.waitForTimeout(500);
      const all = await readings(page);
      const dim = all.filter(r => r.ratio < r.floor).map(r => `${r.ratio} < ${r.floor}  "${r.text}"  ${r.cls}`);
      expect([...new Set(dim)]).toEqual([]);
    });
  }
});
