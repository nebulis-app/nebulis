import { test, expect, type Page, type Route } from '@playwright/test';
import { MOCK, json, ok } from './fixtures/mocks';
import { catalogs, events, images, isoAt, laDateKey, mockHome, objects, plan, targets } from './fixtures/home';

/** Editing starts from the dashboard menu, so open the menu and pick it. */
async function startEditing(page: Page) {
  await page.locator('button[aria-haspopup="menu"]:not([aria-label])').first().click();
  await page.getByRole('menuitem', { name: /^(Edit widgets|Customize a copy)$/ }).click();
}

test.describe('Home', () => {
  test('renders the default board from real API shapes', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', r => { if (r.status() === 503) console.log('503', r.url()); });
    await mockHome(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Tonight/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add widget' })).toHaveCount(0);
    await expect(page.getByText('Shoot tonight')).toBeVisible();
    // Four targets on the board as it ships leave room, so their rows are drawn larger.
    await expect.poll(() => page.locator('[data-shoot-row]').first().evaluate(el => parseFloat(getComputedStyle(el).getPropertyValue('--row-unit')))).toBeGreaterThan(0.0625);
    await expect(page.getByText('Sky forecast')).toBeVisible();
    await expect(page.getByText('Night timeline')).toBeVisible();
    await expect(page.getByText('Light pollution')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('a recent capture opens full screen over the page, with a way to its object', async ({ page }) => {
    await page.setViewportSize({ width: 1900, height: 1000 });
    await mockHome(page);
    // Tonight is sky and planning only now; this board has the library widgets the test is about.
    await page.addInitScript(layout => localStorage.setItem('nebulis-home-layout-v2', layout), JSON.stringify([{ type: 'recent', size: { w: 8, h: 2 } }]));
    await page.goto('/');
    await page.getByRole('button', { name: /^View .* full screen$/ }).first().click();
    const viewer = page.getByRole('dialog');
    await expect(viewer).toBeVisible();
    // The board is zoomed; the viewer must not be, or it runs off the window.
    expect((await viewer.boundingBox())!.width).toBeLessThanOrEqual(1900);
    expect(new URL(page.url()).pathname).toBe('/');
    await expect(viewer.locator('a[href^="/object/"]').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
  });

  test('Last night shows the latest night there is when last night had nothing', async ({ page }) => {
    await mockHome(page);
    await page.route('**/api/library/objects', r => r.fulfill(json(ok(objects.map(o => ({ ...o, lastSessionDate: laDateKey(-9) }))))));
    // Tonight is sky and planning only now; this board has the library widgets the test is about.
    await page.addInitScript(layout => localStorage.setItem('nebulis-home-layout-v2', layout), JSON.stringify([{ type: 'lastNight', size: { w: 4, h: 2 } }]));
    await page.goto('/');
    const card = page.locator('[data-home-widget="lastNight"]');
    await expect(card).toContainText('Nothing last night. Latest:');
    await expect(card.getByRole('link').first()).toHaveAttribute('href', /^\/object\//);
  });

  test('the Sky forecast names the next clear night, unless that has a card of its own', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await mockHome(page);
    await page.route(/\/api\/forecast/, async r => {
      const body = structuredClone(MOCK.forecast);
      for (const hour of body.hourly) hour.cloudCover = 100;
      body.nightRatings = [{ ...body.nightRatings[0], date: laDateKey(3), score: 80 }];
      await r.fulfill(json(ok(body)));
    });
    await page.goto('/');
    const card = page.locator('[data-home-widget="forecast"]');
    await expect(card.getByText('Next clear night', { exact: true })).toBeVisible();
    await expect(page.locator('[data-home-widget="bestWindow"]')).toHaveCount(0);

    await page.addInitScript(layout => localStorage.setItem('nebulis-home-layout-v2', layout), JSON.stringify([
      { type: 'forecast', size: { w: 9, h: 2 } }, { type: 'bestWindow', size: { w: 3, h: 2 } },
    ]));
    await page.reload();
    await expect(page.locator('[data-home-widget="bestWindow"]')).toContainText('Next clear night');
    await expect(card).not.toContainText('Next clear night');
  });

  test('the Moon card and the next clear night have their lines', async ({ page }) => {
    await mockHome(page);
    const full = { ...events.events[0], id: 'full', kind: 'moonPhase', title: 'Full Moon', details: { phase: 2 }, peak: isoAt(24 * 12) };
    await page.route(/\/api\/sky-events\?/, r => r.fulfill(json(ok({ ...events, events: [full] }))));
    // The Moon lists its dark hours and next full Moon only when it is three rows tall; the shipped boards draw it shorter.
    await page.addInitScript(layout => localStorage.setItem('nebulis-home-layout-v2', layout), JSON.stringify([
      { type: 'moon', size: { w: 3, h: 3 } }, { type: 'bestWindow', size: { w: 3, h: 2 } },
    ]));
    await page.goto('/');
    const moon = page.locator('[data-home-widget="moon"]');
    for (const label of ['Dark sky', 'Moon tonight', 'Next full']) await expect(moon).toContainText(label);
    const fullDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Los_Angeles' }).format(new Date(full.peak));
    await expect(moon).toContainText(`Next full${fullDate}`);
    await expect(page.locator('[data-home-widget="bestWindow"]')).toContainText('Next clear night');
  });

  test('adds a widget, persists the layout across a reload, and removes it again', async ({ page }) => {
    await mockHome(page);
    await page.goto('/');
    await startEditing(page);
    await page.getByRole('button', { name: 'Add widget', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Add a widget');
    await page.getByRole('dialog').locator('li', { hasText: 'Catalog progress' }).getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
    await page.reload();
    const added = page.locator('[data-home-widget="catalog"]');
    await expect(added).toBeVisible();

    await startEditing(page);
    await added.getByRole('button', { name: 'Remove Catalog progress' }).click();
    await expect(added).toHaveCount(0);
    await page.reload();
    await expect(page.locator('[data-home-widget="moon"]')).toBeVisible();
    await expect(added).toHaveCount(0);
  });

  test('the Add widget dialog returns focus to its trigger when closed', async ({ page }) => {
    await mockHome(page);
    await page.goto('/');
    await startEditing(page);
    const trigger = page.getByRole('button', { name: 'Add widget', exact: true });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Add a widget' });
    await expect(dialog).toBeVisible();
    await expect.poll(() => dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  // Where the widget lands is tested in home-editing.spec.ts. This is about the zoom: pointer distances must not be scaled.
  test('tile size grows the widgets, stays after a reload, and the drag label follows the pointer when zoomed', async ({ page }) => {
    await page.setViewportSize({ width: 1900, height: 1000 });
    await mockHome(page);
    await page.goto('/');
    const card = page.locator('[data-home-widget="moon"]');
    const before = (await card.boundingBox())!.height;
    await startEditing(page);
    await page.getByRole('slider', { name: /Tile size/ }).fill('1.4');
    expect((await card.boundingBox())!.height).toBeCloseTo(before * 1.4, -1);
    await page.reload();
    await startEditing(page);
    await expect(page.getByRole('slider', { name: /Tile size/ })).toHaveValue('1.4');

    const handle = page.getByRole('button', { name: /^Drag Moon/ });
    await handle.scrollIntoViewIfNeeded();
    const start = (await handle.boundingBox())!;
    const chip = page.locator('[data-drag-chip]');
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2 - 40, start.y + start.height / 2, { steps: 6 });
    await expect(chip).toBeVisible();
    const held = (await chip.boundingBox())!.x;
    await page.mouse.move(start.x + start.width / 2 - 160, start.y + start.height / 2, { steps: 12 });
    await page.waitForTimeout(300);
    // The chip is what follows the pointer; the board reflows underneath it.
    expect(held - (await chip.boundingBox())!.x).toBeCloseTo(120, -1);
    await page.mouse.up();
  });

  test('dashboards: open a built-in, change it, name the copy, come back after a reload', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await mockHome(page);
    await page.goto('/');
    await page.getByRole('button', { name: /^Tonight/ }).click();
    await page.getByRole('menuitemradio', { name: /Gallery/ }).click();
    await expect(page.getByRole('button', { name: /^Gallery/ })).toBeVisible();
    await expect(page.locator('[data-home-widget="spotlight"]')).toBeVisible();

    // A built-in can only be saved as something new.
    await startEditing(page);
    await page.getByRole('button', { name: 'Add widget', exact: true }).click();
    await page.getByRole('dialog').locator('li', { hasText: 'Suggested target' }).getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Gallery is built in and can’t be changed.');
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Night rig');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Night rig/ })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('button', { name: /^Night rig/ })).toBeVisible();
    await expect(page.getByText('Suggested target')).toBeVisible();

    // The built-in is as it ships.
    await page.getByRole('button', { name: /^Night rig/ }).click();
    await page.getByRole('menuitemradio', { name: /Gallery/ }).click();
    await expect(page.locator('[data-home-widget="spotlight"]')).toBeVisible();
    await expect(page.getByText('Suggested target')).toHaveCount(0);
  });

  test('tile size starts at 100%', async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 900 });
    await mockHome(page);
    await page.goto('/');
    await startEditing(page);
    await expect(page.getByRole('slider', { name: /Tile size/ })).toHaveValue('1');
  });

  test('Library is still reachable at /library', async ({ page }) => {
    await mockHome(page);
    await page.goto('/library');
    await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/library');
  });
});

const BOARD = [
  { type: 'targetGrid', size: { w: 12, h: 5 } },
  { type: 'hourly', size: { w: 12, h: 4 } },
  { type: 'shoot', size: { w: 6, h: 5 } },
  { type: 'lightPollution', size: { w: 3, h: 2 } },
];

const FAMILIES = ['Emission Nebula', 'Galaxy', 'Open Cluster', 'Supernova Remnant', 'Planetary Nebula'];
const manyTargets = Array.from({ length: 15 }, (_, i) => ({
  ...MOCK.plannerTargets[0], id: `NGC${7000 + i}`, name: `Target ${i + 1}`, type: FAMILIES[i % FAMILIES.length],
  libraryObjectId: null, isInWishlist: false, isAlreadyImaged: false, tonightRank: 0.95 - i / 100,
  maxAlt: 70 - i, maxAltTime: isoAt(3), risesAt: isoAt(1), setsAt: isoAt(6), magnitude: 8.2, ra: 5.5, dec: 20,
}));

async function mockTonightWidgets(page: Page, posted: unknown[]) {
  await mockHome(page);
  await page.addInitScript(layout => localStorage.setItem('nebulis-home-layout-v2', layout), JSON.stringify(BOARD));
  await page.route('**/api/wishlist', r => r.fulfill(json(ok([]))));
  await page.route('**/api/planner/tonight**', r => r.fulfill(json(ok({
    locationSet: true, targets: manyTargets, totalVisible: manyTargets.length,
    nightStart: isoAt(-1), nightEnd: isoAt(8), sunset: isoAt(-2), sunrise: isoAt(9), timelineStart: isoAt(-2), timelineEnd: isoAt(9),
    moonIllumination: 42, moonPhase: 'Waxing Crescent', observerLat: 37.77, observerLon: -122.42,
    observerTimezone: 'America/Los_Angeles', siteId: 'site-1', siteName: 'Backyard',
  }))));
  await page.route('**/api/planned-sessions**', r => {
    if (r.request().method() === 'GET') return r.fulfill(json(ok(posted)));
    const body = r.request().postDataJSON();
    posted.push({ ...plan[0], ...body, id: posted.length + 1 });
    return r.fulfill(json(ok(posted[posted.length - 1])));
  });
}

test.describe('Home tonight widgets', () => {
  test('ten mixed targets, ten rows to shoot, and Plan tonight adds a block', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewportSize({ width: 1600, height: 1000 });
    const posted: unknown[] = [];
    await mockTonightWidgets(page, posted);
    await page.goto('/');

    const grid = page.locator('[data-home-widget="targetGrid"]');
    await expect(grid.locator('[data-home-target]')).toHaveCount(10);
    for (const type of FAMILIES) await expect(grid.getByText(type).first()).toBeVisible();
    await expect(page.locator('[data-home-widget="shoot"]').getByRole('button', { name: /^Plan .* tonight$/ })).toHaveCount(10);
    // Ten targets fill the card, so the rows stay at their smallest.
    const size = await page.locator('[data-home-widget="shoot"] [data-home-object-name]').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize) / parseFloat(getComputedStyle(document.documentElement).fontSize));
    expect(size).toBeLessThan(0.8125 * 1.1);
    await expect(page.locator('[data-home-widget="lightPollution"]')).toContainText('Bortle');
    await expect(page.locator('[data-home-widget="hourly"]')).toBeVisible();

    await grid.getByRole('button', { name: 'Plan Target 1 tonight' }).click();
    await expect(page.getByText(/^Target 1 planned /)).toBeVisible();
    expect(posted).toHaveLength(1);
    await expect(grid.getByRole('button', { name: 'Target 1 is planned tonight' })).toBeDisabled();

    const before = await grid.locator('[data-home-target]').evaluateAll(els => els.map(e => e.getAttribute('data-home-target')));
    await grid.getByRole('button', { name: 'Shuffle' }).click();
    const after = await grid.locator('[data-home-target]').evaluateAll(els => els.map(e => e.getAttribute('data-home-target')));
    expect(after).not.toEqual(before);
    expect(errors).toEqual([]);
  });
});

test.describe('Home audit fixes', () => {
  const boom = (r: Route) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ data: null, error: 'boom' }) });

  async function open(page: Page, board: [string, number, number][], before?: () => Promise<void>) {
    await mockHome(page);
    await before?.();
    await page.addInitScript(layout => localStorage.setItem('nebulis-home-layout-v2', layout),
      JSON.stringify(board.map(([type, w, h]) => ({ type, size: { w, h } }))));
    await page.goto('/');
  }
  const widget = (page: Page, type: string) => page.locator(`[data-home-widget="${type}"]`);

  test('System health names the telescope that is off, not the first one', async ({ page }) => {
    const scope = MOCK.allTelescopeStatusList[0];
    await open(page, [['health', 6, 1]], () => page.route('**/api/telescopes/status/all', r => r.fulfill(json(ok([
      { ...scope, id: 'a', name: 'Seestar', online: true }, { ...scope, id: 'b', name: 'Dwarf 3', online: false },
    ])))));
    await expect(widget(page, 'health')).toContainText('1/2 Dwarf 3 offline');
    await expect(widget(page, 'health')).not.toContainText('Seestar');
  });

  test('a New Moon gets no verdict, because the server gives it none', async ({ page }) => {
    const moon = { ...events.events[0], id: 'new', kind: 'moonPhase', title: 'New Moon', details: { phase: 0 }, local: { ...events.events[0].local, verdict: 'unknown', reason: 'The darkest nights of the month are the few around this one.' } };
    await open(page, [['events', 6, 2]], () => page.route(/\/api\/sky-events\?/, r => r.fulfill(json(ok({ ...events, events: [moon] })))));
    await expect(widget(page, 'events')).toContainText('New Moon');
    await expect(widget(page, 'events')).not.toContainText(/Marginal|Good/);
  });

  test('System health does not say nominal when it could not check', async ({ page }) => {
    await open(page, [['health', 8, 1]], () => page.route('**/api/storage/system', boom));
    await expect(widget(page, 'health')).toContainText('Couldn’t check', { timeout: 20_000 });
    await expect(widget(page, 'health')).toContainText('Needs attention');
    await expect(widget(page, 'health')).not.toContainText('All systems nominal');
  });

  for (const bars of [true, false]) test(`Shoot tonight draws larger rows when the card has room, and never past its edge (${bars ? 'with' : 'without'} progress)`, async ({ page }) => {
    const measure = () => widget(page, 'shoot').locator('[data-shoot-row]').evaluateAll(els => {
      const scroller = els[0].parentElement!.parentElement!;
      const name = els[0].querySelector('[data-home-object-name]')!;
      return { rows: els.length, font: parseFloat(getComputedStyle(name).fontSize), spill: scroller.scrollHeight - scroller.clientHeight, row: els[0].getBoundingClientRect().height, room: scroller.getBoundingClientRect().height };
    });
    await open(page, [['shoot', 6, 3], ['weather', 3, 3], ['lightPollution', 3, 2]], async () => { if (!bars) await page.route(/\/api\/.*(progress|goals)/, r => /catalog/.test(r.request().url()) ? r.fallback() : r.fulfill(json(ok([])))); });
    await expect(widget(page, 'shoot').locator('[data-shoot-row]')).toHaveCount(4);
    const root = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    for (const width of [1100, 1280, 1456, 1920, 2560]) {
      await page.setViewportSize({ width, height: 1100 });
      await page.waitForTimeout(150);
      const m = await measure();
      if (process.env.SHOT_DIR) { console.log(width, JSON.stringify(m)); await widget(page, 'shoot').screenshot({ path: `${process.env.SHOT_DIR}/shoot-${test.info().project.name}-${bars ? 'bars' : 'plain'}-${width}.png` }); }
      expect(m.spill, `spill at ${width}`).toBeLessThanOrEqual(1);
      expect(m.font / root, `name size at ${width}`).toBeGreaterThan(0.8125 * (bars ? 1.05 : 1.2));
    }
    // One column: the card is as tall as its rows, so there is nothing to fill.
    await page.setViewportSize({ width: 390, height: 900 });
    await page.waitForTimeout(150);
    const phone = await measure();
    if (process.env.SHOT_DIR) await widget(page, 'shoot').screenshot({ path: `${process.env.SHOT_DIR}/shoot-phone-${bars ? 'bars' : 'plain'}.png` });
    expect(phone.font / root).toBeCloseTo(0.8125, 2);
    expect(phone.room).toBeGreaterThan(phone.row * 4 - 2);
  });

  for (const lang of ['en', 'de']) {
    test(`System health keeps its times and free space on one line (${lang})`, async ({ page }) => {
      await page.addInitScript(l => localStorage.setItem('nebulis-language', l), lang);
      await open(page, [['spotlight', 6, 3], ['processing', 6, 2], ['health', 6, 1]], () => page.route('**/api/library/import/status', r =>
        r.fulfill(json(ok({ running: false, lastRun: isoAt(-30), filesDone: 0, filesTotal: 0, error: null })))));
      const times = widget(page, 'health').getByText(lang === 'de' ? 'gestern' : 'yesterday', { exact: true });
      for (const width of [1024, 1152, 1280, 1440, 1728, 1920]) {
        await page.setViewportSize({ width, height: 1000 });
        await expect(times).toHaveCount(2);
        const fit = await times.evaluateAll(els => els.map(el => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const row = el.closest('a')!.parentElement!;
          return { lines: range.getClientRects().length, cut: el.scrollWidth - el.clientWidth, spill: row.scrollWidth - row.clientWidth };
        }));
        for (const f of fit) {
          expect(f.lines, `lines at ${width}`).toBe(1);
          expect(f.cut, `cut at ${width}`).toBeLessThanOrEqual(1);
          expect(f.spill, `spill at ${width}`).toBeLessThanOrEqual(1);
        }
        // What the times no longer give up must not be cut from the telescope or the free space instead.
        const cut = await widget(page, 'health').locator('.line-clamp-2').evaluateAll(els => els.filter(el => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1).map(el => el.textContent));
        expect(cut, `cut text at ${width}`).toEqual([]);
        const split = await widget(page, 'health').locator('.line-clamp-2').evaluateAll(els => els.flatMap(el => {
          const words: string[] = [];
          const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let node = walk.nextNode(); node; node = walk.nextNode()) {
            for (const m of node.textContent!.matchAll(/\S+/g)) {
              const range = document.createRange();
              range.setStart(node, m.index);
              range.setEnd(node, m.index + m[0].length);
              if (range.getClientRects().length > 1) words.push(m[0]);
            }
          }
          return words;
        }));
        expect(split, `split words at ${width}`).toEqual([]);
        if (process.env.SHOT_DIR) await widget(page, 'health').screenshot({ path: `${process.env.SHOT_DIR}/${lang}-${width}.png` });
      }
    });
  }

  for (const [name, type, url] of [
    ['planner', 'shoot', /\/api\/planner\/tonight\?siteId/],
    ['planner', 'suggested', /\/api\/planner\/tonight\?siteId/],
    ['telescope status', 'control', /\/api\/telescopes\/status\/all/],
    ['catalog progress', 'catalog', /\/api\/catalogs\/.*\/progress/],
    ['library', 'processing', /\/api\/library\/objects$/],
    ['sky events', 'events', /\/api\/sky-events\?/],
    ['storage', 'storage', /\/api\/storage\/system/],
  ] as const) {
    test(`${type} says it could not load when the ${name} request fails`, async ({ page }) => {
      const size: Record<string, [number, number]> = { shoot: [6, 3], storage: [3, 1] };
      const [w, h] = size[type] ?? [4, 2];
      await open(page, [[type, w, h]], () => page.route(url, boom));
      await expect(widget(page, type)).toContainText('Couldn’t load this', { timeout: 20_000 });
      await expect(widget(page, type).getByRole('button', { name: 'Retry' })).toBeVisible();
    });
  }

  test('a backup that fails says so', async ({ page }) => {
    await open(page, [['backup', 4, 1]], () => page.route('**/api/storage/db-backups', r => r.request().method() === 'GET' ? r.fallback() : boom(r)));
    await widget(page, 'backup').getByRole('button', { name: 'Run now' }).click();
    await expect(widget(page, 'backup').getByRole('alert')).toHaveText('Backup didn’t run');
  });

  test('the clear-sky bar is not labeled Cloud', async ({ page }) => {
    await open(page, [['weather', 4, 3]]);
    await expect(widget(page, 'weather')).toContainText('Clear sky');
  });

  test.describe('in a browser far from the site', () => {
    test.use({ timezoneId: 'Asia/Tokyo' });
    test('Suggested target gives its time in the site zone', async ({ page }) => {
      const at = '2030-01-15T06:53:00Z'; // 10:53 PM in Los Angeles, 3:53 PM in Tokyo
      await open(page, [['suggested', 6, 2]], () => page.route('**/api/planner/tonight**', r => r.fulfill(json(ok({
        locationSet: true, observerTimezone: 'America/Los_Angeles',
        targets: [{ ...targets[0], isInWishlist: false, isAlreadyImaged: false, maxAltTime: at }],
      })))));
      await expect(widget(page, 'suggested')).toContainText('10:53');
    });
  });

  test('one session is singular', async ({ page }) => {
    await open(page, [['processing', 4, 2]], () => page.route('**/api/library/objects', r => r.fulfill(json(ok([{ ...objects[0], processingStatus: 'unprocessed', sessionCount: 1 }])))));
    await expect(widget(page, 'processing')).toContainText(/1 session(?!s)/);
  });

  test('catalog progress names the next object by its catalog number', async ({ page }) => {
    await open(page, [['catalog', 6, 2]], () => page.route(/\/api\/catalogs\/(messier|caldwell|herschel400)\/progress/, r => {
      const id = r.request().url().match(/catalogs\/([^/]+)\/progress/)![1] as keyof typeof catalogs;
      r.fulfill(json(ok(catalogs[id])));
    }));
    await expect(widget(page, 'catalog')).toContainText('Next · M1 Crab Nebula');
    await expect(widget(page, 'catalog')).toContainText('Next · C31 Flaming Star Nebula');
    await expect(widget(page, 'catalog')).toContainText('Next · NGC891 Silver Sliver Galaxy');
  });

  test('spotlight formats its date, says Latest processed once, and asks for a smaller picture', async ({ page }) => {
    const image = { ...images[0], date: '2026-11-23', previewUrl: '/api/v1/library/file/thumbnail?w=2048&h=2048&path=a.jpg&v=1' };
    await open(page, [['spotlight', 4, 3]], () => page.route('**/api/library/all-images**', r => r.fulfill(json(ok({ items: [image], total: 1, nextOffset: null })))));
    const tile = widget(page, 'spotlight');
    await expect(tile).toContainText('Nov 23, 2026');
    await expect(tile.getByText('Latest processed')).toHaveCount(1);
    await expect(tile.locator('img')).toHaveAttribute('src', /w=1280&h=1280/);
  });

  test('the widget menu takes its label from the translations', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('nebulis-language', 'de'));
    await open(page, [['moon', 3, 2]]);
    await expect(widget(page, 'moon').locator('header button').first()).toHaveAttribute('aria-label', /Optionen/);
  });

  test('a board with only the Moon does not fetch what other widgets need', async ({ page }) => {
    const seen: string[] = [];
    page.on('request', r => { if (r.url().includes('/api/')) seen.push(r.url().replace(/^.*\/api/, '')); });
    await open(page, [['moon', 3, 2]]);
    await expect(widget(page, 'moon')).toContainText('lit');
    await page.waitForTimeout(1500);
    for (const unwanted of [/planner\/tonight\?siteId/, /library\/all-images/, /library\/objects$/, /catalogs\/.*\/progress/, /iss-passes/, /storage\/system/, /db-backups/]) {
      expect(seen.filter(u => unwanted.test(u)), String(unwanted)).toEqual([]);
    }
  });

  test('the night window is asked for without its targets', async ({ page }) => {
    const request = page.waitForRequest(/planner\/tonight\?.*windowOnly=true/);
    await open(page, [['forecast', 6, 2]]);
    await request;
  });

  test('Control status follows the theme in night mode', async ({ page }) => {
    await open(page, [['control', 4, 2]], async () => {
      await page.route('**/api/telescopes/status/all', r => r.fulfill(json(ok([{ ...MOCK.allTelescopeStatusList[0], kind: 'seestar-s50', online: true }]))));
      await page.route(/\/api\/(v1\/)?telescopes\/scope-1\//, r => r.fulfill(json(ok({}))));
    });
    const status = widget(page, 'control').getByText('Idle', { exact: true });
    await expect(status).toBeVisible();
    await expect(status).not.toHaveAttribute('style', /color/);
  });

  test('night timeline labels fit a phone without overlapping', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, [['timeline', 12, 1]]);
    const card = widget(page, 'timeline');
    const labels = card.locator('[data-timeline-label]');
    await expect(labels).toHaveCount(4);
    const outer = (await card.boundingBox())!;
    const boxes = await labels.evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right }; }));
    for (const b of boxes) {
      expect(b.left).toBeGreaterThanOrEqual(outer.x);
      expect(b.right).toBeLessThanOrEqual(outer.x + outer.width);
    }
    boxes.sort((a, b) => a.left - b.left);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right);
  });

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    test('icon buttons are at least 36px', async ({ page }) => {
      await open(page, [['shoot', 6, 3], ['spotlight', 4, 3], ['lightPollution', 3, 2]]);
      await expect(widget(page, 'shoot').getByRole('button', { name: /tonight/ }).first()).toBeVisible();
      const small = await page.locator('.home-board button').evaluateAll(els => els
        .map(e => ({ label: e.getAttribute('aria-label'), w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height }))
        .filter(b => b.w > 0 && (b.w < 36 || b.h < 36)));
      expect(small).toEqual([]);
    });
  });

  test('object names are in the display face', async ({ page }) => {
    await open(page, [['processing', 4, 2]]);
    await expect(widget(page, 'processing').locator('[data-home-object-name]').first()).toHaveCSS('font-family', /Space Grotesk/);
  });
});

test.describe('Home suggested target', () => {
  for (const size of [{ w: 6, h: 2 }, { w: 3, h: 1 }]) {
    test(`says what its score is, and opens the Planner on that target (${size.w}x${size.h})`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 1000 });
      await mockHome(page);
      await page.addInitScript(l => localStorage.setItem('nebulis-home-layout-v2', l), JSON.stringify([{ type: 'suggested', size }]));
      await page.route('**/api/planner/tonight**', r => r.fulfill(json(ok({
        locationSet: true, targets: [{ ...targets[1], isInWishlist: false, isAlreadyImaged: false }], totalVisible: 1,
        observerTimezone: 'America/Los_Angeles', siteId: 'site-1',
      }))));
      await page.goto('/');
      const card = page.locator('[data-home-widget="suggested"]');
      await expect(card).toContainText('Target score');
      await card.getByText('86', { exact: true }).hover();
      await expect(page.getByRole('tooltip')).toContainText('The weather is not included');
      await card.getByRole('link').first().click();
      await expect(page).toHaveURL(/\/planner$/);
      await expect.poll(() => page.evaluate(() => (history.state as { usr?: { searchQuery?: string } }).usr?.searchQuery
        ?? [...document.querySelectorAll('input')].map(i => i.value).find(v => v === 'M45'))).toBe('M45');
    });
  }
});
