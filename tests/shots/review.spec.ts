/**
 * Screenshots of the pages a change touched, in every theme, at phone and desktop width, for someone to look at.
 *
 *   REVIEW_PAGES=/season,/library/M42 REVIEW_OUT=/abs/folder npx playwright test -c playwright.shots.config.ts
 *
 * The API is the same mock the e2e specs use. It does not cover every page: notes.json names each request that had no data,
 * and REVIEW_MOCKS=/abs/file.json adds some, as { "a URL glob": the data that call answers with }. REVIEW_OUT gets one JPEG per page, theme and width, an index.html that shows
 * them side by side, and notes.json with what a machine can tell: a page wider than the screen, requests with no data, and errors the page threw.
 * Dark (classic) is left out, since it is a color variant of Dark (docs/DESIGN.md 2.4).
 */
import { test } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { json, mockAdminAuth, mockAllRoutes, ok } from '../e2e/fixtures/mocks';

const THEMES = [['dark', 'dark-neutral'], ['light', 'light'], ['space', 'space'], ['night', 'night']] as const;
const SIZES = [['phone', 390, 844], ['desktop', 1440, 900]] as const;

const pages = (process.env.REVIEW_PAGES ?? '').split(',').map(p => p.trim()).filter(Boolean);
const out = process.env.REVIEW_OUT;
const extra: Record<string, unknown> = process.env.REVIEW_MOCKS ? JSON.parse(fs.readFileSync(process.env.REVIEW_MOCKS, 'utf8')) : {};

test('review screenshots', async ({ browser, baseURL }) => {
  if (!out || pages.length === 0) throw new Error('Set REVIEW_PAGES (comma separated paths) and REVIEW_OUT (a folder).');
  test.setTimeout(pages.length * THEMES.length * SIZES.length * 20_000);
  fs.mkdirSync(out, { recursive: true });
  const notes: Array<{ shot: string; problem: string }> = [];
  let sections = '';

  for (const route of pages) {
    const slug = route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home';
    let figures = '';
    for (const [theme, stored] of THEMES) {
      for (const [size, width, height] of SIZES) {
        const context = await browser.newContext({ baseURL, viewport: { width, height }, reducedMotion: 'reduce' });
        const page = await context.newPage();
        const shot = `${slug}-${theme}-${size}.jpg`;
        page.on('pageerror', error => notes.push({ shot, problem: `error: ${error.message}` }));
        await page.addInitScript(value => window.localStorage.setItem('nebulis-theme', value), stored);
        await mockAdminAuth(page);
        await mockAllRoutes(page);
        for (const [glob, data] of Object.entries(extra)) await page.route(glob, r => r.fulfill(json(ok(data))));
        const missing = new Set<string>();
        page.on('response', response => {
          const url = new URL(response.url());
          if (url.pathname.startsWith('/api/') && response.status() >= 400) missing.add(url.pathname);
        });
        await page.goto(route);
        // A page with a live stream never goes idle, so give up waiting and take the picture.
        await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
        await page.waitForTimeout(500);
        for (const request of missing) notes.push({ shot, problem: `no data for ${request}` });
        const wider = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (wider > 1) notes.push({ shot, problem: `page is ${wider}px wider than the screen` });
        await page.screenshot({ path: path.join(out, shot), fullPage: true, type: 'jpeg', quality: 75, animations: 'disabled' });
        await context.close();
        figures += `<figure class="${size}"><figcaption>${theme}, ${size}</figcaption><a href="${shot}"><img src="${shot}" loading="lazy" alt=""></a></figure>`;
      }
    }
    sections += `<h2>${route}</h2><div class="row">${figures}</div>`;
  }

  fs.writeFileSync(path.join(out, 'notes.json'), JSON.stringify(notes, null, 2));
  fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Review screenshots</title>
<style>body{font:14px system-ui;background:#888;margin:16px}.row{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}figure{margin:0}img{display:block;width:100%}.phone{width:200px}.desktop{width:600px}</style>
<h1>Review screenshots</h1>${sections}`);
});
