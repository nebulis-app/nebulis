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
  await page.addInitScript(() => localStorage.setItem('nebulis-tour-seen-v1', '1'));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sky');
  await expect(page.locator('[data-sky-canvas]')).toBeVisible();
  await expect(page.locator('[data-sky-object="NGC188"]')).toBeVisible();
}

const list = (page: Page) => page.locator('[data-sky-list]');

test('the gallery opens the sky map', async ({ page }) => {
  await mockAllRoutes(page);
  await page.route('**/api/catalog/skydome**', r => r.fulfill(json(ok(DOME))));
  await page.goto('/image-gallery');
  await page.getByRole('link', { name: 'Sky map' }).click();
  await expect(page).toHaveURL(/\/sky$/);
  await expect(page.getByRole('heading', { name: 'Sky map', level: 1 })).toBeVisible();
});

test('the time scrubber changes the time shown and where the objects are', async ({ page }) => {
  await openSkyMap(page);
  const map = page.locator('[data-sky-map]');
  const scrubber = page.locator('[data-sky-scrubber]');
  const label = page.locator('[data-sky-time-label]');
  const target = page.locator('[data-sky-object="NGC188"]');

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
  await expect(page.locator('[data-sky-object="NGC40"]')).toHaveCount(0);
  await expect(page.locator('[data-sky-object="NGC188"]')).toBeVisible();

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
  await page.locator('[data-sky-object="NGC188"]').click();

  const panel = page.locator('[data-sky-panel]');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Polarissima Cluster' })).toBeVisible();
  await expect(panel.getByText('Open Cluster')).toBeVisible();
  await expect(panel.getByText('Imaged', { exact: true })).toBeVisible();
  await expect(panel.getByTestId('sky-panel-alt')).toHaveText(/^\d+(\.\d)?°$/);
  await expect(panel.getByRole('link', { name: 'Open object page' })).toHaveAttribute('href', '/object/NGC188');
  await expect(map).toHaveAttribute('data-selected', 'NGC188');

  // The panel's altitude is the list's, for the same moment.
  const listAlt = Number(await page.locator('[data-sky-object="NGC188"]').getAttribute('data-alt'));
  const panelAlt = parseFloat((await panel.getByTestId('sky-panel-alt').textContent())!.replace(',', '.'));
  expect(Math.abs(panelAlt - listAlt)).toBeLessThan(0.1);

  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(panel).toHaveCount(0);
  await expect(map).toHaveAttribute('data-selected', '');

  // Picking from the list centered the map on the target, so a tap in the middle of the map picks it again.
  const box = (await page.locator('[data-sky-canvas]').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(map).toHaveAttribute('data-selected', 'NGC188');
  await expect(panel.getByRole('heading', { name: 'Polarissima Cluster' })).toBeVisible();

  // A catalog-only object links to its catalog page.
  await page.locator('[data-sky-object="NGC40"]').click();
  await expect(panel.getByRole('link', { name: 'Open catalog page' })).toHaveAttribute('href', '/object/NGC40');
  await expect(panel.getByText('Wishlist', { exact: true })).toBeVisible();
});

test('a drag pans the map without selecting, and night mode turns the app red', async ({ page }) => {
  await openSkyMap(page);
  const map = page.locator('[data-sky-map]');
  const box = (await page.locator('[data-sky-canvas]').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, { steps: 8 });
  await page.mouse.up();
  await expect(map).toHaveAttribute('data-selected', '');

  await page.getByRole('button', { name: 'Night mode' }).click();
  await expect(page.locator('html')).toHaveClass(/night/);
  await expect(page.getByRole('button', { name: 'Night mode' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Night mode' }).click();
  await expect(page.locator('html')).not.toHaveClass(/night/);
});

test('a screenshot of the map renders without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await openSkyMap(page);
  await page.locator('[data-sky-object="NGC188"]').click();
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
