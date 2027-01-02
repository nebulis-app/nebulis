/**
 * The sky map (/sky). Its picture is a canvas, so these tests read the state the page exposes beside it: the time
 * it shows (data-sky-time and the "Sky at" label), how many objects of each status the filter lets through
 * (data-sky-count), the list of the user's objects above the horizon with their altitude and azimuth, and the
 * selected target (data-selected and its panel). No pixel colors.
 *
 * The objects are near the north celestial pole on purpose: from the mocked site (San Francisco, 37.8° N) they
 * never set, so they are in the sky at every step of tonight's scrubber whatever day the suite runs.
 */
import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, json, ok } from './fixtures/mocks';

const thumb = (id: string) => `/api/library/objects/${id}/thumbnail?w=96&h=96`;
const DOME = {
  magnitudeLimit: 11.5,
  counts: { imaged: 2, wishlist: 1, catalog: 2 },
  objects: [
    { id: 'NGC188', name: 'Polarissima Cluster', type: 'Open Cluster', typeCode: 'OCl', constellation: 'Cepheus', ra: 0.7975, dec: 85.255, magnitude: 8.1, sizeArcmin: 15, status: 'imaged', libraryObjectId: 'NGC188', thumbnailUrl: thumb('NGC188'), distanceLy: 5000 },
    { id: 'M82', name: 'Cigar Galaxy', type: 'Galaxy', typeCode: 'G', constellation: 'Ursa Major', ra: 9.9314, dec: 69.68, magnitude: 8.4, sizeArcmin: 11, status: 'imaged', libraryObjectId: 'M82', thumbnailUrl: thumb('M82'), distanceLy: 12_000_000 },
    { id: 'NGC40', name: 'Bow-Tie Nebula', type: 'Planetary Nebula', typeCode: 'PN', constellation: 'Cepheus', ra: 0.2178, dec: 72.52, magnitude: 10.7, sizeArcmin: 1, status: 'wishlist', libraryObjectId: null, thumbnailUrl: null },
    { id: 'M81', name: "Bode's Galaxy", type: 'Galaxy', typeCode: 'G', constellation: 'Ursa Major', ra: 9.9258, dec: 69.065, magnitude: 6.9, sizeArcmin: 27, status: 'catalog', libraryObjectId: null, thumbnailUrl: null },
    { id: 'NGC2403', name: 'NGC 2403', type: 'Galaxy', typeCode: 'G', constellation: 'Camelopardalis', ra: 7.6145, dec: 65.6, magnitude: 8.4, sizeArcmin: 22, status: 'catalog', libraryObjectId: null, thumbnailUrl: null },
  ],
};

async function openSkyMap(page: Page) {
  await mockAllRoutes(page);
  await page.route('**/api/catalog/skydome**', r => r.fulfill(json(ok(DOME))));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sky');
  await expect(page.locator('[data-stellarium-map]')).toBeVisible();
  await expect(page.locator('[data-sky-list] [data-sky-object="NGC188"]')).toBeVisible();
}

const list = (page: Page) => page.locator('[data-sky-list]');

test('a link with an object opens the map on it, then drops the parameter', async ({ page }) => {
  // "Show on sky map" in an object's popup (Explore, Wishlist, Planner) opens /sky?object=<id>; ids match without
  // their spaces, as the popup's "NGC 2403" and the sky's "NGC2403" do.
  await mockAllRoutes(page);
  await page.route('**/api/catalog/skydome**', r => r.fulfill(json(ok(DOME))));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sky?object=NGC%202403');
  const panel = page.locator('[data-sky-panel]');
  await expect(panel.getByRole('heading', { name: 'NGC 2403' })).toBeVisible();
  await expect(page.locator('[data-sky-map]')).toHaveAttribute('data-selected', 'NGC2403');
  await expect(page).toHaveURL(/\/sky$/);
  // Arriving from a link selects the object but leaves the telescope frame off; the Telescope button's panel turns it on.
  await page.getByRole('button', { name: 'Telescope', exact: true }).click();
  const frame = page.locator('[data-sky-rig-panel]').getByRole('button', { name: 'Show frame', exact: true });
  await expect(frame).toHaveAttribute('aria-pressed', 'false');
  await frame.click();
  await expect(frame).toHaveAttribute('aria-pressed', 'true');
  // "Frame this object" turns it on too and sizes the mosaic to the object.
  await frame.click();
  await expect(frame).toHaveAttribute('aria-pressed', 'false');
  await panel.getByRole('button', { name: 'Frame this object' }).click();
  // The press outside closed the Telescope panel; open it again to read the toggle.
  await expect(frame).toHaveCount(0);
  await page.getByRole('button', { name: 'Telescope', exact: true }).click();
  await expect(frame).toHaveAttribute('aria-pressed', 'true');
});

test('the Telescope and Layers panels close on Escape, on a press outside and on a click in the sky', async ({ page }) => {
  await openSkyMap(page);
  const rig = page.locator('[data-sky-rig-panel]');
  const open = () => page.getByRole('button', { name: 'Telescope', exact: true }).click();
  await open();
  await expect(rig).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(rig).toHaveCount(0);
  await open();
  await page.locator('[data-sky-list]').click({ position: { x: 5, y: 5 } });
  await expect(rig).toHaveCount(0);
  // The sky is a frame: a click there never reaches the page as a press, but it takes focus from it.
  await open();
  await page.locator('[data-stellarium-map]').click({ position: { x: 300, y: 600 } });
  await expect(rig).toHaveCount(0);
  // A press inside the panel keeps it open.
  await open();
  await rig.getByText('Rotation').click();
  await expect(rig).toBeVisible();
});

test('Explore opens the sky map, and the gallery has no link to it', async ({ page }) => {
  await mockAllRoutes(page);
  await page.route('**/api/catalog/skydome**', r => r.fulfill(json(ok(DOME))));
  await page.route('**/api/wishlist', r => r.fulfill(json(ok([]))));
  await page.route('**/api/explore/categories**', r => r.fulfill(json(ok({ locationSet: true, siteId: 'site-1', siteName: 'Home', categories: [] }))));
  await page.route('**/api/explore/best-tonight**', r => r.fulfill(json(ok({ results: [], locationSet: true }))));
  await page.goto('/library/gallery');
  await expect(page.getByRole('navigation', { name: 'Library views' }).getByRole('link', { name: 'Gallery' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sky map' })).toHaveCount(0);
  await page.goto('/explore');
  await page.getByRole('link', { name: 'Sky map' }).click();
  await expect(page).toHaveURL(/\/sky$/);
  await expect(page.getByRole('heading', { name: 'Sky map', level: 1 })).toBeVisible();
});

test('the time scrubber changes the time shown and where the objects are', async ({ page }) => {
  await openSkyMap(page);
  const map = page.locator('[data-sky-map]');
  const scrubber = page.locator('[data-sky-scrubber]');
  const label = page.locator('[data-sky-time-label]');
  const target = list(page).locator('[data-sky-object="NGC188"]');

  await scrubber.focus();
  await page.keyboard.press('Home');
  const firstTime = await map.getAttribute('data-sky-time');
  const firstLabel = await label.textContent();
  const first = { alt: await target.getAttribute('data-alt'), az: await target.getAttribute('data-az') };

  await page.keyboard.press('End');
  await expect(map).not.toHaveAttribute('data-sky-time', firstTime!);
  await expect(label).not.toHaveText(firstLabel!);
  const lastTime = await map.getAttribute('data-sky-time');
  // From one end of the night to the other is several hours.
  expect(new Date(lastTime!).getTime() - new Date(firstTime!).getTime()).toBeGreaterThan(6 * 3_600_000);
  // The sky has turned: the same object is at another altitude and azimuth.
  const last = { alt: await target.getAttribute('data-alt'), az: await target.getAttribute('data-az') };
  expect(last.az).not.toBe(first.az);
  expect(last.alt).not.toBe(first.alt);

  // One step is five minutes.
  await page.keyboard.press('Home');
  await expect(map).toHaveAttribute('data-sky-time', firstTime!);
  await page.keyboard.press('ArrowRight');
  const stepOn = await map.getAttribute('data-sky-time');
  expect(new Date(stepOn!).getTime() - new Date(firstTime!).getTime()).toBe(5 * 60_000);
});

test('the status filter hides and shows each kind of object', async ({ page }) => {
  await openSkyMap(page);
  const count = (s: string) => page.locator(`[data-sky-count="${s}"]`);
  const pill = (name: string) => page.getByRole('group', { name: 'Show on the map' }).getByRole('button', { name: new RegExp(`^${name}`) });

  await expect(count('imaged')).toHaveText('2');
  await expect(count('wishlist')).toHaveText('1');
  await expect(count('catalog')).toHaveText('2');
  await expect(list(page).locator('[data-sky-object]')).toHaveCount(3);

  await pill('Wishlist').click();
  await expect(pill('Wishlist')).toHaveAttribute('aria-pressed', 'false');
  await expect(count('wishlist')).toHaveText('0');
  await expect(list(page).locator('[data-sky-object="NGC40"]')).toHaveCount(0);
  await expect(list(page).locator('[data-sky-object="NGC188"]')).toBeVisible();

  await pill('Imaged').click();
  await expect(count('imaged')).toHaveText('0');
  await expect(page.getByText('None of your imaged or wishlist objects is above the horizon at this time.')).toBeVisible();

  await pill('Catalog').click();
  await expect(count('catalog')).toHaveText('0');

  await pill('Wishlist').click();
  await pill('Imaged').click();
  await pill('Catalog').click();
  await expect(count('imaged')).toHaveText('2');
  await expect(count('wishlist')).toHaveText('1');
  await expect(count('catalog')).toHaveText('2');
  await expect(list(page).locator('[data-sky-object]')).toHaveCount(3);
});

test('selecting a target opens its panel, from the list and on the map', async ({ page }) => {
  await openSkyMap(page);
  const map = page.locator('[data-sky-map]');
  await list(page).locator('[data-sky-object="NGC188"]').click();

  const panel = page.locator('[data-sky-panel]');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Polarissima Cluster' })).toBeVisible();
  await expect(panel.getByText('Open Cluster')).toBeVisible();
  await expect(panel.getByText('Imaged', { exact: true })).toBeVisible();
  await expect(panel.getByTestId('sky-panel-alt')).toHaveText(/^\d+(\.\d)?°$/);
  await expect(panel.getByRole('link', { name: 'Open object page' })).toHaveAttribute('href', '/object/NGC188');
  await expect(map).toHaveAttribute('data-selected', 'NGC188');

  // The panel's altitude is the list's, for the same moment.
  const listAlt = Number(await list(page).locator('[data-sky-object="NGC188"]').getAttribute('data-alt'));
  const panelAlt = parseFloat((await panel.getByTestId('sky-panel-alt').textContent())!.replace(',', '.'));
  expect(Math.abs(panelAlt - listAlt)).toBeLessThan(0.1);

  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(panel).toHaveCount(0);
  await expect(map).toHaveAttribute('data-selected', '');

  // A catalog-only object links to its catalog page.
  await list(page).locator('[data-sky-object="NGC40"]').click();
  await expect(panel.getByRole('link', { name: 'Open catalog page' })).toHaveAttribute('href', '/object/NGC40');
  await expect(panel.getByText('Wishlist', { exact: true })).toBeVisible();
});

test('a screenshot of the map renders without errors', async ({ page }) => {
  const errors: string[] = [];
  // Stellarium runs in a sandboxed frame with no storage of its own; that frame's complaint is expected.
  page.on('pageerror', e => { if (!/sandboxed and lacks the 'allow-same-origin'/.test(e.message)) errors.push(e.message); });
  await openSkyMap(page);
  await list(page).locator('[data-sky-object="NGC188"]').click();
  await page.screenshot({ path: test.info().outputPath('sky-map.png') });
  expect(errors).toEqual([]);
});

test('the Universe view places the objects at their distance, and a dot on the strip selects one', async ({ page }) => {
  await openSkyMap(page);
  await page.locator('[data-sky-mode="universe"]').click();
  await expect(page.locator('[data-universe-canvas]')).toBeVisible();
  await expect(page.getByText('The Milky Way', { exact: true })).toBeVisible();
  // M82 is 12 million light-years off: out of the opening view, so a chip on the edge points at it.
  await expect(page.locator('[data-universe-chip]', { hasText: 'Cigar Galaxy' })).toBeVisible();
  await page.locator('[data-universe-strip]').getByRole('button', { name: 'Polarissima Cluster, 5,000 ly' }).click();
  await expect(page.locator('[data-universe]')).toHaveAttribute('data-selected', 'NGC188');
  await expect(page.locator('[data-sky-panel]').getByText('5,000 ly')).toBeVisible();
});

test('folding sends the side panels to their screen edge and centers the bottom one', async ({ page }) => {
  await openSkyMap(page);
  await list(page).locator('[data-sky-object="NGC188"]').first().click();
  const stage = (await page.locator('[data-sky-stage]').boundingBox())!;
  const bottom = page.locator('section').filter({ has: page.locator('[data-sky-time-label]') });
  const openBottom = (await bottom.boundingBox())!;

  await page.locator('section[aria-labelledby="sky-mine-title"] [data-sky-fold]').click();
  const left = (await page.locator('[data-sky-edge="left"]').boundingBox())!;
  expect(left.x).toBeLessThanOrEqual(stage.x + 1);

  await page.locator('[data-sky-panel] [data-sky-fold]').click();
  const right = (await page.locator('[data-sky-edge="right"]').boundingBox())!;
  expect(right.x + right.width).toBeGreaterThanOrEqual(stage.x + stage.width - 1);

  await bottom.locator('[data-sky-fold]').click();
  const pill = (await page.getByRole('button', { name: /Tonight/ }).boundingBox())!;
  // Folded, it sits centered under where the panel was.
  expect(Math.abs(pill.x + pill.width / 2 - (openBottom.x + openBottom.width / 2))).toBeLessThan(2);

  // Each opens again from where it went.
  await page.locator('[data-sky-edge="left"]').click();
  await expect(page.locator('section[aria-labelledby="sky-mine-title"]')).toBeVisible();
  await page.locator('[data-sky-edge="right"]').click();
  await expect(page.locator('[data-sky-panel]')).toBeVisible();
});

test('pressing a mark on the time bar picks the step it stands for, and dusk and dawn are named', async ({ page }) => {
  await openSkyMap(page);
  const scrubber = page.locator('[data-sky-scrubber]');
  const marks = page.locator('[data-sky-mark]');
  await expect(marks.filter({ hasText: 'Dark' })).toHaveCount(1);
  await expect(marks.filter({ hasText: 'Dawn' })).toHaveCount(1);
  for (const mark of await marks.all()) {
    const box = (await mark.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(scrubber).toHaveValue((await mark.getAttribute('data-step'))!);
  }
});
