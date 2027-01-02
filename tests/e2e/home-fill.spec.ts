import { test, expect, type Page } from '@playwright/test';
import { MOCK, json, ok } from './fixtures/mocks';
import { isoAt, laDateKey, mockHome, objects } from './fixtures/home';

/** The two boards the owner looked at, with a Seestar that is idle, one that is off, and a target left to suggest. */
async function open(page: Page, board: [string, number, number][], lang: string, theme: string) {
  await mockHome(page);
  const scope = { ...MOCK.allTelescopeStatusList[0], kind: 'seestar-s50', configured: true };
  await page.route('**/api/telescopes/status/all', r => r.fulfill(json(ok([{ ...scope, id: 'scope-1', name: 'Seestar', online: true }, { ...scope, id: 'scope-2', name: 'Second Seestar', online: false }]))));
  await page.route('**/api/telescopes/*/scope/telemetry', r => r.fulfill(json(ok({
    readAt: isoAt(0), device: { firmware: '9.75' }, power: { batteryPercent: 100, charging: true }, activity: { working: [] },
    storage: { current: 'emmc', volumes: [{ name: 'emmc', state: null, freeMb: 41677, totalMb: 106291, usedPercent: 61 }] },
  }))));
  await page.route(/\/telescopes\/scope-\d\/trends/, r => r.fulfill(json(ok({
    telescopeId: 'x', configs: [], focus: { points: [], fits: [] }, maintenance: [],
    nights: [2, 3].map(d => ({ night: laDateKey(-d), configId: null, focalMm: 250, weather: null, guiding: null, frames: { count: 90, fwhmArcsec: 3.24, elongation: 1.12, stars: 400, score: 80, bad: 1, flags: { soft: 0, spots: 0, clouds: 0 } } })),
  }))));
  // Due south three hours from now, so its path rises and falls through the night.
  const transit = Date.parse(isoAt(3)) / 86_400_000 + 2_440_587.5 - 2_451_545;
  const ra = ((((280.46062 + 360.98564737 * transit - 122.42) % 360) + 360) % 360) / 15;
  const suggested = { ...MOCK.plannerTargets[0], id: 'NGC2024', name: 'Flame Nebula', isInWishlist: false, isAlreadyImaged: false, libraryObjectId: null, tonightRank: 0.87, maxAlt: 52, maxAltTime: isoAt(3), magnitude: 2, majorAxisArcmin: 30, ra, dec: -1.9 };
  await page.route('**/api/planner/tonight**', async r => {
    await r.fulfill(json(ok({
      locationSet: true, targets: [suggested], totalVisible: 1, nightStart: isoAt(-1), nightEnd: isoAt(8), sunset: isoAt(-2), sunrise: isoAt(9),
      moonIllumination: 42, moonPhase: 'Waxing Crescent', observerLat: 37.77, observerLon: -122.42, observerTimezone: 'America/Los_Angeles', siteId: 'site-1', siteName: 'Backyard',
    })));
  });
  const disk = { ...MOCK.systemStorage.disk, freeFormatted: '137.64 GB', usedPercent: 86 };
  await page.route('**/api/storage/system', r => r.fulfill(json(ok({ ...MOCK.systemStorage, disk }))));
  const picture = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="#345"/></svg>');
  await page.route(/thumbnail|\/catalog\/[^/]+\/image/, r => r.fulfill({ contentType: 'image/svg+xml', body: picture }));
  await page.route('**/api/library/objects', r => r.fulfill(json(ok(objects.map(o => ({ ...o, lastSessionDate: laDateKey(-3) }))))));
  await page.addInitScript(([l, th]) => { localStorage.setItem('nebulis-language', l); localStorage.setItem('nebulis-theme', th); }, [lang, theme]);
  await page.addInitScript(l => localStorage.setItem('nebulis-home-layout-v2', l), JSON.stringify(board.map(([type, w, h]) => ({ type, size: { w, h } }))));
  await page.goto('/');
  await page.waitForLoadState('networkidle');
}

/** How much of each card's body is empty below and above its content, and anything that runs past its edge. */
const measure = (page: Page) => page.locator('[data-home-widget]').evaluateAll(cards => cards.map(card => {
  const body = card.querySelector('header')!.nextElementSibling!.getBoundingClientRect();
  const leaves = [...card.querySelectorAll('header ~ div *')].filter(el => !el.children.length && !el.closest('[aria-hidden="true"].invisible')).map(el => el.getBoundingClientRect()).filter(r => r.width > 1 && r.height > 1);
  const top = Math.min(...leaves.map(r => r.top)), bottom = Math.max(...leaves.map(r => r.bottom));
  // The largest empty band across the card's whole width.
  const spans = leaves.map(r => [r.top, r.bottom]).sort((a, b) => a[0] - b[0]);
  let edge = body.top, gap = 0;
  for (const [a, b] of [...spans, [body.bottom, body.bottom]]) { gap = Math.max(gap, a - edge); edge = Math.max(edge, b); }
  return { type: (card as HTMLElement).dataset.homeWidget, empty: gap / body.height, over: Math.max(body.top - top, bottom - body.bottom) };
}));

const BOARD: [string, number, number][] = [
  ['control', 6, 2], ['rigCare', 6, 2], ['weather', 3, 3], ['suggested', 6, 2], ['lastNight', 4, 2],
];

test.describe('Home cards use their space', () => {
  for (const [width, lang, theme] of [[1100, 'en', 'dark'], [1440, 'en', 'dark'], [1920, 'en', 'light'], [2560, 'en', 'dark'], [1440, 'de', 'dark']] as const) {
    test(`no large empty band and nothing cut off at ${width}, ${lang}, ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1200 });
      await open(page, BOARD, lang, theme);
      await expect(page.locator('[data-home-widget="suggested"]')).toContainText('Flame Nebula');
      await expect(page.locator('[data-home-widget="control"]')).toContainText(/42.GB/);
      await expect(page.locator('[data-home-widget="control"]')).toContainText('Second Seestar');
      await expect(page.locator('[data-home-widget="weather"]')).toContainText('63%');
      await page.waitForTimeout(300);
      if (process.env.SHOT_DIR) await page.locator('.home-board').screenshot({ path: `${process.env.SHOT_DIR}/fill-${test.info().project.name}-${width}-${lang}-${theme}.png` });
      for (const m of await measure(page)) {
        expect(m.over, `${m.type} runs past its card`).toBeLessThanOrEqual(1);
        expect(m.empty, `${m.type} has an empty band`).toBeLessThan(0.25);
      }
    });
  }

  for (const [width, lang] of [[1280, 'en'], [1400, 'en'], [1440, 'de'], [1920, 'en']] as const) {
    test(`Sky forecast and System health stay inside their cards at ${width}, ${lang}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, [['forecast', 6, 2], ['bestWindow', 3, 2], ['health', 3, 2]], lang, 'dark');
      await expect(page.locator('[data-home-widget="health"]')).toContainText('Second Seestar');
      await expect(page.locator('[data-home-widget="forecast"] a')).toBeVisible();
      await page.waitForTimeout(300);
      if (process.env.SHOT_DIR) await page.locator('.home-board').screenshot({ path: `${process.env.SHOT_DIR}/tonight-${width}-${lang}.png` });
      for (const m of await measure(page)) expect(m.over, `${m.type} runs past its card`).toBeLessThanOrEqual(1);
    });
  }
});
