/**
 * Small text and controls that once fell under the bar, one case each. 4.5:1 for text people read or press, 3:1 for a
 * button that is off (docs/DESIGN.md section 6). The ratio is the computed text color against the pixels painted behind
 * it, so a gradient or a tinted panel counts. Set CONTRAST_LOG=1 to print every ratio.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { MOCK, json, mockAdminAuth, mockAllRoutes, mockWishlist, ok } from './fixtures/mocks';

const ALL = ['dark-neutral', 'dark-classic', 'light', 'space', 'night'] as const;

interface Reading { ratio: number; fg: number[]; bg: number[]; disabled: boolean }

async function read(target: Locator): Promise<Reading> {
  const page = target.page();
  await target.scrollIntoViewIfNeeded();
  const front = await target.evaluate(el => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const style = getComputedStyle(el);
    ctx.fillStyle = el instanceof SVGElement ? style.fill : style.color;
    ctx.fillRect(0, 0, 1, 1);
    const color = Array.from(ctx.getImageData(0, 0, 1, 1).data);
    let opacity = 1;
    for (let n: Element | null = el; n; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity);
    el.setAttribute('data-measured', '');
    return { color, alpha: (color[3] / 255) * opacity, disabled: (el.closest('button') as HTMLButtonElement | null)?.disabled ?? false };
  });
  const hide = await page.addStyleTag({ content: '[data-measured], [data-measured] * { color: transparent !important; fill: transparent !important; transition: none !important; }' });
  const shot = await target.screenshot();
  await hide.evaluate(node => (node as Element).remove());
  await target.evaluate(el => el.removeAttribute('data-measured'));
  const bg = await page.evaluate(async base64 => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    return [0, 1, 2].map(channel => {
      const values: number[] = [];
      for (let i = channel; i < data.length; i += 4) values.push(data[i]);
      return values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    });
  }, shot.toString('base64'));
  const fg = bg.map((b, i) => front.color[i] * front.alpha + b * (1 - front.alpha));
  const luminance = (c: number[]) => c
    .map(v => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return { ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100, fg, bg, disabled: front.disabled };
}

/** Red-light mode: whatever is painted has far more red than anything else. */
const isRed = ([r, g, b]: number[]) => g <= Math.max(12, r * 0.5) && b <= Math.max(12, r * 0.5);

async function expectReadable(name: string, theme: string, target: Locator, floor?: number): Promise<Reading> {
  await expect(target).toBeVisible();
  const reading = await read(target);
  const bar = floor ?? (reading.disabled ? 3 : 4.5);
  if (process.env.CONTRAST_LOG) console.log(`RATIO|${name}|${theme}|${reading.ratio}|${reading.disabled ? 'off' : ''}`);
  expect.soft(reading.ratio, `${name} in ${theme}`).toBeGreaterThanOrEqual(bar);
  return reading;
}

async function open(page: Page, theme: string, path: string, extra?: () => Promise<unknown>) {
  await page.addInitScript(t => localStorage.setItem('nebulis-theme', t), theme);
  // No cross-fades, so a button that has just turned on is measured in its final colors.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockAdminAuth(page);
  await mockAllRoutes(page);
  await extra?.();
  await page.goto(path);
}

// Targets that score in every band, high in the sky.
const scored = [68, 90, 45].map((score, i) => ({ ...MOCK.plannerTargets[i], tonightRank: score, maxAlt: 75, isAlreadyImaged: false }));
const mockScored = (page: Page) => () => page.route('**/api/planner/tonight**', r => {
  const iso = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  return r.fulfill(json(ok({
    locationSet: true, targets: scored, totalVisible: scored.length, nightStart: iso(-1), nightEnd: iso(8), sunset: iso(-2), sunrise: iso(9),
    timelineStart: iso(-2), timelineEnd: iso(9), moonIllumination: 42, moonPhase: 'Waxing Crescent', observerLat: 37.77, observerLon: -122.42,
    observerTimezone: 'America/Los_Angeles',
  })));
});

test.describe('Light: small colored text', () => {
  test('Home target scores', async ({ page }) => {
    await open(page, 'light', '/', mockScored(page));
    const scores = page.locator('.home-board span.tabular-nums').filter({ hasText: /^(68|90|45)$/ });
    await expect(scores.first()).toBeVisible();
    for (const score of await scores.all()) await expectReadable(`Home score ${await score.textContent()}`, 'light', score);
  });

  test('Wishlist Max alt', async ({ page }) => {
    await open(page, 'light', '/explore?tab=wishlist', async () => { await mockScored(page)(); await mockWishlist(page); });
    await expectReadable('Wishlist Max alt', 'light', page.getByText('75°', { exact: true }).first());
  });

  test('Control: chosen telescope name', async ({ page }) => {
    await open(page, 'light', '/control/scope-1', () => mockScopes(page));
    await expectReadable('Control telescope name', 'light', page.locator('nav a[aria-current="page"] span[title]').first());
  });

  test('Gallery Processed count', async ({ page }) => {
    await open(page, 'light', '/library/gallery?type=all');
    await expectReadable('Gallery Processed count', 'light', page.locator('button[aria-label="Processed"] span.tabular-nums'));
  });

  test('observation: That night, captions and chart axis', async ({ page }) => {
    // Where it was shot, so the hero draws the night chart.
    await open(page, 'light', '/observations/M42/2024-03-15', () => page.route('**/api/library/observations/**', r =>
      r.fulfill(json(ok({
        ...MOCK.observationDetail, fileCoordinates: { lat: 37.77, lon: -122.42 },
        capture: { integrationSec: 3600, framesStacked: 360, exposureSec: 10, filter: 'LP' },
      })))));
    await expectReadable('That night', 'light', page.getByRole('heading', { name: 'That night' }));
    for (const label of ['Integration', 'Frames stacked', 'Exposure']) {
      const caption = page.getByText(label, { exact: true }).first();
      await expectReadable(`Caption ${label}`, 'light', caption);
      expect.soft(await caption.evaluate(el => parseFloat(getComputedStyle(el).fontSize)), `${label} size`).toBeGreaterThanOrEqual(11);
    }
    await expectReadable('Altitude axis', 'light', page.locator('section', { hasText: 'That night' }).locator('svg text').first());
  });
});

const block = (id: number, name: string, offsetH: number) => {
  const startTime = new Date(Date.now() + offsetH * 3_600_000).toISOString();
  const endTime = new Date(Date.now() + (offsetH + 1) * 3_600_000).toISOString();
  return { id, objectId: name, objectName: name, ra: 5.58, dec: -5.4, startTime, endTime, notes: '', framingSetup: null, filter: null, createdAt: startTime, updatedAt: startTime };
};

for (const theme of ALL) {
  for (const planned of [false, true]) {
    test(`Planner header in ${theme}, ${planned ? 'with' : 'without'} blocks`, async ({ page }) => {
      await open(page, theme, '/planner', () => page.route('**/api/planned-sessions**', r => r.fulfill(json(ok(planned ? [block(1, 'M42', 1), block(2, 'M51', 3)] : [])))));
      for (const name of ['Optimize plan', 'Run']) {
        const button = page.getByRole('button', { name, exact: true });
        await expectReadable(`${name}${planned ? '' : ' (no blocks)'}`, theme, button.locator('xpath=.'));
        await expect(button).toBeEnabled({ enabled: planned });
      }
      if (planned) await expect(page.getByRole('button', { name: 'Run', exact: true })).toHaveClass(/bg-action/);
    });
  }

  test(`buttons that are off in ${theme}`, async ({ page }) => {
    // One admin only, whose Delete is off.
    await open(page, theme, '/settings?tab=account&section=users', () => page.route('**/api/auth/users', r => r.fulfill(json(ok([MOCK.users[0], { ...MOCK.users[1], role: 'viewer' }])))));
    await expectReadable('Users Delete', theme, page.locator('button:disabled', { hasText: 'Delete' }).first());
    await page.goto('/settings?tab=danger');
    await expectReadable('Download .log.gz', theme, page.getByRole('button', { name: 'Download .log.gz' }));
    await page.goto('/settings?tab=general');
    await expectReadable('Interface size Reset', theme, page.getByRole('button', { name: 'Reset', exact: true }).first());
    await page.goto('/logbook');
    const logIt = page.getByRole('button', { name: 'Log it' });
    await expectReadable('Logbook Log it (off)', theme, logIt);
    await page.locator('main textarea').fill('Clear sky');
    await expectReadable('Logbook Log it (on)', theme, logIt);
  });
}

async function mockScopes(page: Page) {
  const scopes = [['scope-1', 'Backyard S50', '#f59e0b'], ['scope-2', 'Travel S30', '#6366f1']];
  await page.route('**/api/telescopes', r => r.fulfill(json(ok(scopes.map(([id, name, color]) => ({ ...MOCK.telescopes[0], id, name, color, kind: 'seestar-s50' }))))));
  await page.route('**/api/telescopes/status/all', r => r.fulfill(json(ok(scopes.map(([id, name, color]) => ({ ...MOCK.allTelescopeStatusList[0], id, name, color }))))));
}

test.describe('Night', () => {
  test('Control telescope dots are red', async ({ page }) => {
    await open(page, 'night', '/control/scope-1', () => mockScopes(page));
    const dots = page.locator('main nav a span[role="img"]');
    await expect(dots).toHaveCount(2);
    for (const dot of await dots.all()) expect.soft(isRed((await read(dot)).bg), 'dot').toBe(true);
  });

  test('map zoom buttons, credit strip, link and pin are red', async ({ page }) => {
    await page.route(/arcgisonline/, r => r.abort());
    await open(page, 'night', '/observations', () => page.route('**/observations/locations**', r => r.fulfill(json(ok([
      { objectId: 'M42', objectName: 'Orion Nebula', date: '2024-03-15', lat: 37.7, lon: -122.4, source: 'fits', telescopeId: 'scope-1' },
    ])))));
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    for (const [name, selector] of [['Map zoom in', '.leaflet-control-zoom-in'], ['Map zoom out', '.leaflet-control-zoom-out'], ['Map credit', '.leaflet-control-attribution'], ['Map credit link', '.leaflet-control-attribution a >> nth=0'], ['Map pin', '.nebulis-site-marker > div']]) {
      const reading = await expectReadable(name, 'night', page.locator(selector));
      expect.soft(isRed(reading.bg), `${name} fill ${reading.bg}`).toBe(true);
      expect.soft(isRed(reading.fg), `${name} ink ${reading.fg}`).toBe(true);
    }
    await expect(page.locator('.leaflet-container')).toHaveCSS('background-color', 'rgb(10, 0, 0)');
    // Leaflet's own flag is blue and yellow.
    await expect(page.locator('.leaflet-attribution-flag')).toBeHidden();
  });

  test('sentences and pressable text reach 4.5:1', async ({ page }) => {
    await open(page, 'night', '/settings');
    await expectReadable('Settings Appearance description', 'night', page.getByText(/^How Nebulis looks/));
    await page.goto('/calibrations');
    await expectReadable('Calibrations section note', 'night', page.getByText(/^Calibration that recent nights/));
    await page.goto('/logbook');
    await expectReadable('Logbook chosen Observation', 'night', page.getByRole('radio', { name: 'Observation' }).first());
    await expectReadable('Logbook chosen All', 'night', page.getByRole('radio', { name: 'All', exact: true }));
    await page.goto('/library/gallery?type=all');
    await expectReadable('Gallery Processed count', 'night', page.locator('button[aria-label="Processed"] span.tabular-nums'));
    await mockScopes(page);
    await page.route('**/api/seestar/connection-key', r => r.fulfill(json(ok({ present: false, fingerprint: null, savedAt: null }))));
    await page.goto('/control/scope-1');
    await expectReadable('ZWO download page link', 'night', page.getByRole('link', { name: /download page/ }).first());
  });
});
