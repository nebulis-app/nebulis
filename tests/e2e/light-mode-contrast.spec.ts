/**
 * Regression guard for the light-theme contrast work (see docs/light-mode-plan.md).
 *
 * Light mode has no per-component color logic to unit test - it's a handful of
 * CSS custom-property overrides in the `.light` scope of src/index.css. The
 * risk isn't a logic bug, it's someone tweaking a hex value later and quietly
 * dropping a token back below AA. So this asserts real computed contrast
 * ratios (WCAG relative luminance) on representative elements pulled from the
 * live DOM, not on the source hex values.
 */
import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockViewerAuth } from './fixtures/mocks';

async function contrastAgainstAncestorBg(page: Page, selector: string, pseudo?: string): Promise<number> {
  return page.locator(selector).first().evaluate((el, pseudoEl) => {
    // Resolve every CSS color through a canvas, so color-mix()/oklab() and alpha
    // blend exactly as the browser painted them, not as a naive string split.
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const rgba = (css: string): number[] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = 'rgba(0,0,0,0)';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    };
    const over = (top: number[], base: number[]): number[] =>
      base.map((b, i) => Math.round(top[i] * (top[3] / 255) + b * (1 - top[3] / 255)));
    const chain: Element[] = [];
    for (let n = el.parentElement; n; n = n.parentElement) chain.unshift(n);
    let bg = [255, 255, 255, 255];
    for (const n of chain) bg = over(rgba(getComputedStyle(n).backgroundColor), bg);
    bg = over(rgba(getComputedStyle(el).backgroundColor), bg);

    const rawFg = rgba(getComputedStyle(el, pseudoEl || undefined).color);
    const a = rawFg[3] / 255;
    const fg = rawFg.slice(0, 3).map((v, i) => Math.round(v * a + bg[i] * (1 - a)));
    const luminance = (c: number[]): number => {
      const [r, g, b] = c.slice(0, 3).map(v => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [hi, lo] = [luminance(fg), luminance(bg)].sort((m, n) => n - m);
    return (hi + 0.05) / (lo + 0.05);
  }, pseudo);
}

test.describe('Light theme contrast', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('nebulis-theme', 'light'));
    await mockAllRoutes(page);
  });

  test('primary filled button (bg-accent-500 + white text) passes AA', async ({ page }) => {
    // The Observations calendar/list/map toggle uses bg-accent-500 text-white
    // unconditionally (both themes) - the exact pattern that was 2.15:1 in
    // light mode before the accent-500 token was darkened.
    await page.goto('/observations');
    await page.waitForTimeout(500);
    const ratio = await contrastAgainstAncestorBg(page, 'role=button[name="Calendar"]');
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  test('active nav link passes AA-large / UI-component contrast', async ({ page }) => {
    await page.goto('/library');
    await page.waitForTimeout(500);
    const ratio = await contrastAgainstAncestorBg(page, 'nav a:has-text("Library")');
    expect(ratio).toBeGreaterThanOrEqual(3.0);
  });

  test('muted secondary text ("N objects in library") passes AA', async ({ page }) => {
    await page.goto('/library');
    // The count only shows once a search narrows the list.
    await page.getByPlaceholder(/search objects/i).fill('m3');
    await page.waitForTimeout(500);
    const ratio = await contrastAgainstAncestorBg(page, 'p:has-text("in library")');
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  test('search placeholder passes AA', async ({ page }) => {
    // The placeholder is the only instruction on an unlabelled search field, so
    // it is functional text, not decoration. It sat at 2.6:1 on white.
    await page.goto('/library');
    await page.waitForTimeout(300);
    const ratio = await contrastAgainstAncestorBg(page, 'input[placeholder]', '::placeholder');
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  test('page canvas is visibly separated from a raised card', async ({ page }) => {
    // A viewer's page: an admin is taken to Settings.
    await mockViewerAuth(page);
    await page.goto('/storage');
    await page.waitForTimeout(500);
    const [pageBg, cardBg] = await Promise.all([
      page.evaluate(() => getComputedStyle(document.body).backgroundColor),
      page.locator('h1:has-text("Storage")').locator('xpath=following::*[contains(@class,"rounded")][1]').evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      ),
    ]);
    expect(pageBg).not.toBe(cardBg);
  });
});

test.describe('Dark theme contrast', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('nebulis-theme', 'dark-neutral'));
    await mockAllRoutes(page);
  });

  test('forecast source footnote passes AA', async ({ page }) => {
    // This line sat at slate-600 on the void (~2.3:1): the smallest and least
    // legible text on the page, and the one that says where the numbers came from.
    await page.goto('/forecast');
    const ratio = await contrastAgainstAncestorBg(page, 'p:has-text("Open-Meteo")');
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });
});

// Status text across the app: errors, warnings and "good" verdicts, on the canvas, on a card and on its own tint.
test.describe('Light theme status colors', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('nebulis-theme', 'light'));
    await mockAllRoutes(page);
    await page.goto('/library');
    await page.locator('#main-content').waitFor();
  });

  const probe = (page: Page, html: string) => page.evaluate(markup => {
    const box = document.createElement('div');
    box.innerHTML = markup;
    document.querySelector('#main-content')!.append(box);
  }, html);

  for (const hue of ['red', 'emerald', 'amber']) {
    for (const step of [300, 400, 500, 600]) {
      test(`text-${hue}-${step} is readable`, async ({ page }) => {
        // Only classes the app uses exist in the stylesheet.
        const used = await page.evaluate(name => Array.from(document.styleSheets).some(sheet => {
          const walk = (rules: CSSRuleList): boolean => Array.from(rules).some(rule =>
            (rule instanceof CSSStyleRule && rule.selectorText.split(',').some(s => s.trim().endsWith(`.${name}`)))
            || ('cssRules' in rule && walk((rule as CSSGroupingRule).cssRules)));
          return walk(sheet.cssRules);
        }), `text-${hue}-${step}`);
        test.skip(!used, 'not used by the app');
        await probe(page, `<p style="background:#f3f3f5"><span id="canvas" class="text-${hue}-${step}">x</span></p>`
          + `<p style="background:#fff"><span id="card" class="bg-${hue}-500/10 text-${hue}-${step}">x</span></p>`);
        expect(await contrastAgainstAncestorBg(page, '#canvas')).toBeGreaterThanOrEqual(4.5);
        expect(await contrastAgainstAncestorBg(page, '#card')).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  test('a status label over a dark overlay keeps its bright color', async ({ page }) => {
    await probe(page, '<div class="on-dark" style="background:#111"><span id="over" class="text-emerald-400">x</span><span id="warn" class="text-amber-300">x</span></div>');
    expect(await contrastAgainstAncestorBg(page, '#over')).toBeGreaterThanOrEqual(4.5);
    expect(await contrastAgainstAncestorBg(page, '#warn')).toBeGreaterThanOrEqual(4.5);
  });
});
