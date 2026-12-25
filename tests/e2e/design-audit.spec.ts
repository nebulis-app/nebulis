/**
 * Design guardrails from the design reference, asserted on the rendered pages instead of
 * the source: one radius scale, readable type, and the shared page header. ESLint holds the class
 * names (local/no-off-scale-radius); this holds what actually reaches the screen, including radii
 * that come from CSS rather than a class.
 */
import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockViewerAuth } from './fixtures/mocks';

const PAGES = ['/', '/observations', '/catalogs', '/storage', '/explore'];
// 8, 12, 16 and 24px, plus "full" (Tailwind's rounded-full is a huge number) and 50% shapes.
const ON_SCALE = new Set([0, 8, 12, 16, 24]);

async function offScaleRadii(page: Page): Promise<{ bad: string[]; checked: number }> {
  return page.evaluate((onScale) => {
    const bad: string[] = [];
    let checked = 0;
    for (const el of Array.from(document.querySelectorAll('button, a, input, select, textarea'))) {
      const r = el.getBoundingClientRect();
      if (r.width < 24 || r.height < 24) continue; // dots, swatches and handles are marks, not controls
      checked++;
      const raw = getComputedStyle(el).borderTopLeftRadius;
      if (raw.includes('%')) continue;
      const px = parseFloat(raw);
      if (px >= 100 || onScale.includes(px)) continue;
      bad.push(`${el.tagName.toLowerCase()} ${px}px "${(el.textContent ?? '').trim().slice(0, 24)}"`);
    }
    return { bad, checked };
  }, Array.from(ON_SCALE));
}

for (const theme of ['dark', 'light']) {
  test.describe(`Design audit (${theme})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('nebulis-theme', t), theme === 'dark' ? 'dark-neutral' : theme);
      await mockAllRoutes(page);
    });

    for (const path of PAGES) {
      test(`${path}: every control is on the radius scale`, async ({ page }) => {
        await page.goto(path);
        await page.waitForTimeout(600);
        const { bad, checked } = await offScaleRadii(page);
        expect(checked, 'the audit must actually inspect controls').toBeGreaterThan(3);
        expect(bad).toEqual([]);
      });

      test(`${path}: no visible text under 10px`, async ({ page }) => {
        await page.goto(path);
        await page.waitForTimeout(600);
        const tiny = await page.evaluate(() => {
          const out: string[] = [];
          let seen = 0;
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const text = (n.textContent ?? '').trim();
            const el = n.parentElement;
            if (!text || !el) continue;
            const box = el.getBoundingClientRect();
            if (box.width === 0 || box.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
            const size = parseFloat(getComputedStyle(el).fontSize);
            seen++;
            if (size < 10) out.push(`${size}px "${text.slice(0, 24)}"`);
          }
          return { out, seen };
        });
        expect(tiny.seen, 'the audit must actually read text').toBeGreaterThan(10);
        expect(tiny.out).toEqual([]);
      });
    }
  });
}

test('Storage uses the shared page header (20px title)', async ({ page }) => {
  await mockAllRoutes(page);
  // A viewer's page: an admin is taken to Settings.
  await mockViewerAuth(page);
  await page.goto('/storage');
  const size = await page.locator('h1').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(size).toBe(20);
});

test('Primary buttons carry the action ink, never white on amber (Dark)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nebulis-theme', 'dark-neutral'));
  await mockAllRoutes(page);
  await page.goto('/catalogs');
  await page.waitForTimeout(600);
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll('button, a'))) {
      const cs = getComputedStyle(el);
      if (cs.backgroundColor === 'rgb(251, 191, 36)' && cs.color === 'rgb(255, 255, 255)') out.push((el.textContent ?? '').trim());
    }
    return out;
  });
  expect(bad).toEqual([]);
});
