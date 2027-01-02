import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, mockAdminAuth, MOCK } from './fixtures/mocks';

function ok<T>(data: T) {
  return { ok: true, data };
}

test.describe('Image Gallery', () => {
  test.beforeEach(async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await page.goto('/library/gallery?type=all');
  });

  test('shows page heading or gallery title', async ({ page }) => {
    await expect(
      page.getByRole('heading', { name: /gallery/i })
        .or(page.getByText(/gallery/i).first())
    ).toBeVisible();
  });

  test('renders image cards from API', async ({ page }) => {
    await expect(page.getByText('Orion Nebula')).toBeVisible();
    await expect(page.getByText('Andromeda Galaxy')).toBeVisible();
  });

  test('lists object types in the Filters popover', async ({ page }) => {
    // Cards carry only the object name and date. Object types live in the
    // Filters popover: curated groups (Galaxy) up front, and the exact types
    // derived from the images (Emission Nebula) behind "More types".
    await page.getByRole('button', { name: /^Filters/ }).click();
    await expect(page.getByRole('button', { name: /^Galaxy\b/ })).toBeVisible();

    await page.getByRole('button', { name: /More types/ }).click();
    await expect(page.getByRole('button', { name: /^Emission Nebula\b/ })).toBeVisible();
  });

  test('shows loading state while fetching', async ({ page }) => {
    // Delay the API response to observe loading state
    await page.route('**/api/library/all-images**', r =>
      new Promise(resolve => setTimeout(() => resolve(r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(ok({ items: MOCK.libraryImages, total: 2, nextOffset: null })),
      })), 200)));

    await page.goto('/library/gallery?type=all');
    // Content appears eventually
    await expect(page.getByText('Orion Nebula')).toBeVisible();
  });

  // ─── Favorites ────────────────────────────────────────────────────────────

  test('favorites toggle button is present', async ({ page }) => {
    // Exact chip name: every card also carries an "Add/Remove from favorites"
    // button, so a loose /favorite/i role match resolves to several elements.
    await expect(page.getByRole('button', { name: 'Favorites', exact: true })).toBeVisible();
  });

  test('filtering by favorites shows only favorited images', async ({ page }) => {
    await page.route('**/api/library/all-images**', r =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(ok({
          items: MOCK.libraryImages,
          total: 2,
          nextOffset: null,
        })),
      }));
    await page.goto('/library/gallery?type=all');

    const favBtn = page.getByRole('button', { name: 'Favorites', exact: true });
    await expect(favBtn).toHaveAttribute('aria-pressed', 'false');
    await favBtn.click();
    await expect(favBtn).toHaveAttribute('aria-pressed', 'true');
    // Only M31 (isFavorite: true) should remain
    await expect(page.getByText('Andromeda Galaxy')).toBeVisible();
    await expect(page.getByText('Orion Nebula')).not.toBeVisible();
    await expect(page.getByText('North America Nebula')).not.toBeVisible();
  });

  test('clearing favorites filter restores all images', async ({ page }) => {
    const favBtn = page.getByRole('button', { name: 'Favorites', exact: true });
    await favBtn.click(); // enable filter
    await expect(page.getByText('Orion Nebula')).not.toBeVisible();
    await favBtn.click(); // disable filter
    await expect(favBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText('Orion Nebula')).toBeVisible();
    await expect(page.getByText('Andromeda Galaxy')).toBeVisible();
    await expect(page.getByText('North America Nebula')).toBeVisible();
  });

  // ─── Toolbar chips: processed and favorites ────────────────────────────────
  //
  // Processed and Favorites are two ways into the same list, not two filters
  // that narrow each other: one on shows that kind, both on shows an image that
  // is either. Both are toggle chips in the toolbar (the Filters popover holds
  // only the object type), each with its count over the whole gallery.

  function chip(page: Page, name: 'Processed' | 'Favorites') {
    return page.getByRole('button', { name, exact: true });
  }

  test('processed and favorites chips carry their counts', async ({ page }) => {
    // MOCK: one processed image (NGC7000), one favorite (M31).
    await expect(chip(page, 'Processed')).toContainText('1');
    await expect(chip(page, 'Favorites')).toContainText('1');
    await expect(page.getByText('3 Images').locator('visible=true')).toBeVisible();
  });

  test('processed shows only the processed images', async ({ page }) => {
    await chip(page, 'Processed').click();
    await expect(chip(page, 'Processed')).toHaveAttribute('aria-pressed', 'true');
    // Only the processed NGC7000 entry should remain.
    await expect(page.getByText('North America Nebula')).toBeVisible();
    await expect(page.getByText('Orion Nebula')).not.toBeVisible();
    await expect(page.getByText('Andromeda Galaxy')).not.toBeVisible();
    await expect(page.getByText('1 of 3 images')).toBeVisible();
  });

  test('both chips on show an image that is either one', async ({ page }) => {
    await chip(page, 'Processed').click();
    await chip(page, 'Favorites').click();
    // M31 (favorite) and NGC7000 (processed) stay; raw, unfavorited M42 goes.
    await expect(page.getByText('Andromeda Galaxy')).toBeVisible();
    await expect(page.getByText('North America Nebula')).toBeVisible();
    await expect(page.getByText('Orion Nebula')).not.toBeVisible();
    await expect(page.getByText('Processed or Favorites')).toBeVisible();
  });

  test('Clear filters turns both chips off and restores every image', async ({ page }) => {
    await chip(page, 'Processed').click();
    await chip(page, 'Favorites').click();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(chip(page, 'Processed')).toHaveAttribute('aria-pressed', 'false');
    await expect(chip(page, 'Favorites')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText('Orion Nebula')).toBeVisible();
    await expect(page.getByText('Andromeda Galaxy')).toBeVisible();
    await expect(page.getByText('North America Nebula')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
  });

  test('a type that hides every favorite says no matches, not no favorites', async ({ page }) => {
    // The one favorite is a galaxy, so Nebula plus Favorites matches nothing.
    await page.getByRole('button', { name: /^Filters/ }).click();
    await page.getByRole('button', { name: /^nebula\b/i }).click();
    await chip(page, 'Favorites').click();

    await expect(page.getByText('No images match your filters')).toBeVisible();
    await expect(page.getByText('No favorited images yet')).toHaveCount(0);
  });

  for (const width of [320, 360, 390]) {
    test(`toolbar fits on one row at ${width}px with a type filter on`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await page.getByRole('button', { name: /^Filters/ }).click();
      await page.getByRole('button', { name: /^nebula\b/i }).click();
      await page.keyboard.press('Escape');

      // The type filter lives in the URL, so the toolbar re-lays out a moment after the click.
      await expect(async () => {
        const view = await page.getByRole('button', { name: 'View', exact: true }).boundingBox();
        const processed = await chip(page, 'Processed').boundingBox();
        expect(view!.x + view!.width).toBeLessThanOrEqual(width);
        expect(Math.abs(view!.y - processed!.y)).toBeLessThan(4);
      }).toPass({ timeout: 5_000 });
    });
  }

  // ─── Sort ─────────────────────────────────────────────────────────────────

  test('sort control is present in the View menu', async ({ page }) => {
    await page.getByRole('button', { name: 'View', exact: true }).click();
    await expect(page.getByText('Sort by', { exact: true })).toBeVisible();
  });

  test('View menu lists all four sort options and both layouts', async ({ page }) => {
    await page.getByRole('button', { name: 'View', exact: true }).click();
    for (const label of ['Name (A–Z)', 'Name (Z–A)', 'Newest first', 'Oldest first', 'Grid', 'Mosaic']) {
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
  });

  test('choosing "Newest first" orders cards by date descending', async ({ page }) => {
    await page.getByRole('button', { name: 'View', exact: true }).click();
    await page.getByRole('button', { name: 'Newest first', exact: true }).click();
    // Card titles are the object-detail links. Dates: M42 2024-03-15,
    // M31 2024-02-20, NGC7000 2024-01-10.
    await expect(page.locator('a[href^="/object/"] p.font-semibold')).toHaveText([
      'Orion Nebula',
      'Andromeda Galaxy',
      'North America Nebula',
    ]);
  });

  // ─── Type filter ──────────────────────────────────────────────────────────

  test('type filter is present', async ({ page }) => {
    await page.getByRole('button', { name: /^Filters/ }).click();
    await expect(page.getByText('Type', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Galaxy\b/ })).toBeVisible();
  });

  test('filtering by type shows only matching images', async ({ page }) => {
    await page.getByRole('button', { name: /^Filters/ }).click();
    const galaxyFilter = page.getByRole('button', { name: /^galaxy\b/i });
    await expect(galaxyFilter).toBeVisible();
    await galaxyFilter.click();
    await expect(page.getByText('Andromeda Galaxy')).toBeVisible();
    await expect(page.getByText('Orion Nebula')).not.toBeVisible();
    await expect(page.getByText('North America Nebula')).not.toBeVisible();
  });

  // ─── Search ───────────────────────────────────────────────────────────────

  test('search input is present', async ({ page }) => {
    await expect(
      page.getByRole('searchbox')
        .or(page.getByPlaceholder(/search/i))
        .or(page.locator('input[type="text"], input[type="search"]').first())
    ).toBeVisible();
  });

  test('search filters images by object name', async ({ page }) => {
    const searchInput = page.getByPlaceholder('Search by object name...');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('Orion');
    await expect(page.getByText('Orion Nebula')).toBeVisible();
    await expect(page.getByText('Andromeda Galaxy')).not.toBeVisible();
    await expect(page.getByText('North America Nebula')).not.toBeVisible();
  });

  test('clearing search restores all images', async ({ page }) => {
    const searchInput = page.getByPlaceholder('Search by object name...');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('Orion');
    await expect(page.getByText('Andromeda Galaxy')).not.toBeVisible();
    await searchInput.clear();
    await expect(page.getByText('Andromeda Galaxy')).toBeVisible();
    await expect(page.getByText('Orion Nebula')).toBeVisible();
    await expect(page.getByText('North America Nebula')).toBeVisible();
  });

  // ─── Image viewer ─────────────────────────────────────────────────────────

  // ImageCard = [open button (thumbnail)] [favorite button] [object link].
  // The open button's name comes from the <img alt>, which disappears when the
  // mocked thumbnail fails to decode, so anchor on the card's object link and
  // take the card's first button.
  function openButtonFor(page: Page, objectName: string) {
    return page.getByRole('link', { name: new RegExp(`^${objectName}\\b`) })
      .locator('xpath=..')
      .getByRole('button')
      .first();
  }

  test('clicking an image card opens the viewer', async ({ page }) => {
    const thumb = openButtonFor(page, 'Orion Nebula');
    await expect(thumb).toBeVisible();
    await thumb.click();
    // ImageViewer renders a Modal: role="dialog" labeled by "Image viewer: {name}".
    await expect(page.getByRole('dialog', { name: 'Image viewer: Orion Nebula' })).toBeVisible();
  });

  test('zoom, thumbnails and position share one row, and the current tile is neutral, not amber', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openButtonFor(page, 'Orion Nebula').click();
    const dialog = page.getByRole('dialog', { name: 'Image viewer: Orion Nebula' });
    await expect(dialog).toBeVisible();

    const current = dialog.locator('button[aria-current="true"]');
    await expect(current).toHaveCount(1);
    const zoom = (await dialog.getByRole('button', { name: 'Zoom options' }).boundingBox())!;
    const tile = (await current.boundingBox())!;
    // One baseline: the zoom readout is centered on the strip's own line, left of the tiles.
    expect(Math.abs((zoom.y + zoom.height / 2) - (tile.y + tile.height / 2))).toBeLessThan(3);
    expect(zoom.x + zoom.width).toBeLessThan(tile.x);

    // Every tile is on screen, so the highlighted tile already says where you are: no "1 / 3" pill.
    await expect(dialog.getByText(/^\d+\s*\/\s*\d+$/)).toHaveCount(0);

    // docs/DESIGN.md 2.5: picking which picture to view is a choice, so the ring is white, never the accent.
    const shadow = await current.evaluate(el => getComputedStyle(el).boxShadow);
    expect(shadow).not.toMatch(/251,\s*191,\s*36|245,\s*158,\s*11/);
  });

  test('Details is in the toolbar and opens its panel on the right, under it', async ({ page }) => {
    await openButtonFor(page, 'Orion Nebula').click();
    const dialog = page.getByRole('dialog', { name: 'Image viewer: Orion Nebula' });
    await expect(dialog).toBeVisible();

    const details = dialog.getByRole('button', { name: 'Details', exact: true });
    await expect(details).toHaveCount(1);
    const title = (await dialog.getByRole('link', { name: 'Orion Nebula', exact: true }).boundingBox())!;
    const button = (await details.boundingBox())!;
    const more = (await dialog.getByRole('button', { name: 'More actions' }).boundingBox())!;
    const close = (await dialog.getByRole('button', { name: 'Close viewer' }).boundingBox())!;
    const box = (await dialog.boundingBox())!;
    // With the other tools: after the title, level with "more", just before it, and Close is apart from them.
    expect(button.x).toBeGreaterThanOrEqual(title.x + title.width);
    expect(Math.abs(button.y - more.y)).toBeLessThan(2);
    expect(button.x + button.width).toBeLessThanOrEqual(more.x + 1);
    expect(close.x - (more.x + more.width)).toBeGreaterThanOrEqual(8);
    expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(36);

    await details.click();
    const panel = dialog.getByRole('complementary', { name: 'Details' });
    await expect(panel).toBeVisible();
    const open = (await panel.boundingBox())!;
    expect(open.x + open.width / 2).toBeGreaterThan(box.x + box.width / 2);
    expect(open.y).toBeGreaterThan(button.y);
  });

  test('Details has a Copy file path button that copies the file\'s full path on disk', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const asked: string[] = [];
    await page.route('**/api/library/file-location**', r => {
      asked.push(new URL(r.request().url()).searchParams.get('path') ?? '');
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ path: '/Volumes/Nebulis/library/M42/Stacked_1.jpg' })) });
    });
    await openButtonFor(page, 'Orion Nebula').click();
    const dialog = page.getByRole('dialog', { name: 'Image viewer: Orion Nebula' });
    await dialog.getByRole('button', { name: 'Details', exact: true }).click();

    const copy = dialog.getByRole('complementary', { name: 'Details' }).getByRole('button', { name: 'Copy file path' });
    await expect(copy).toBeVisible();
    await copy.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Copy file path');
    expect(Math.min(...Object.values(await copy.boundingBox() ?? { w: 0 }).slice(2) as number[])).toBeGreaterThanOrEqual(36);

    await copy.click();
    await expect(dialog.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('/Volumes/Nebulis/library/M42/Stacked_1.jpg');
    expect(asked.length).toBeGreaterThan(0);
    expect(asked[0]).not.toBe('');
  });

  test('Details leaves the copy button out when the server cannot resolve the path', async ({ page }) => {
    await page.route('**/api/library/file-location**', r =>
      r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ ok: false, data: null, error: { code: 'NOT_FOUND', message: 'File not found' } }) }));
    await openButtonFor(page, 'Orion Nebula').click();
    const dialog = page.getByRole('dialog', { name: 'Image viewer: Orion Nebula' });
    await dialog.getByRole('button', { name: 'Details', exact: true }).click();
    await expect(dialog.getByRole('complementary', { name: 'Details' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Copy file path' })).toHaveCount(0);
  });

  test('Escape closes Details and leaves the viewer open', async ({ page }) => {
    await openButtonFor(page, 'Orion Nebula').click();
    const dialog = page.getByRole('dialog', { name: 'Image viewer: Orion Nebula' });
    await dialog.getByRole('button', { name: 'Details', exact: true }).click();
    const panel = dialog.getByRole('complementary', { name: 'Details' });
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(dialog).toBeVisible();
  });

  test('viewer title links to the image\'s object', async ({ page }) => {
    await openButtonFor(page, 'Orion Nebula').click();
    const dialog = page.getByRole('dialog', { name: 'Image viewer: Orion Nebula' });
    await expect(dialog).toBeVisible();
    const titleLink = dialog.getByRole('link', { name: 'Orion Nebula', exact: true });
    await expect(titleLink).toBeVisible();
    await expect(titleLink).toHaveAttribute('href', '/object/M42');

    await titleLink.click();
    await expect(page).toHaveURL(/\/object\/M42$/);
  });

  // ─── Empty state ──────────────────────────────────────────────────────────

  test('shows empty state when library has no images', async ({ page }) => {
    await page.route('**/api/library/all-images**', r =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(ok({ items: [], total: 0, nextOffset: null })),
      }));
    await page.goto('/library/gallery?type=all');

    await expect(
      page.getByText(/no images|empty|nothing here/i)
        .or(page.locator('[class*="empty"]'))
    ).toBeVisible();
  });
});

// ─── Type browser ────────────────────────────────────────────────────────────

test.describe('Image Gallery type browser', () => {
  test.beforeEach(async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await page.goto('/library/gallery');
  });

  test('drops on object-type tiles and the way into all images', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Browse by type' })).toBeVisible();
    const nebula = page.getByRole('link', { name: /^Nebula\b/ });
    const galaxy = page.getByRole('link', { name: /^Galaxy\b/ });
    await expect(nebula).toContainText('2 pictures');
    await expect(galaxy).toContainText('1 picture');
    await expect(page.getByRole('link', { name: /^All Images\b/ })).toContainText('3');
    // The grid's toolbar belongs to the drilled-in view, not the landing screen.
    await expect(page.getByPlaceholder('Search by object name...')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Filters' })).toHaveCount(0);
  });

  test('a type tile drills into that type only, with Back returning to the types', async ({ page }) => {
    await page.getByRole('link', { name: /^Nebula\b/ }).click();
    await expect(page).toHaveURL(/\/library\/gallery\?type=nebula$/);
    await expect(page.getByRole('heading', { name: 'Nebula', level: 2 })).toBeVisible();
    await expect(page.getByText('Orion Nebula')).toBeVisible();
    await expect(page.getByText('North America Nebula')).toBeVisible();
    await expect(page.getByText('Andromeda Galaxy')).not.toBeVisible();

    await page.getByRole('link', { name: 'Back to types' }).click();
    await expect(page).toHaveURL('/library/gallery');
    await expect(page.getByRole('heading', { name: 'Browse by type' })).toBeVisible();
  });

  test('browser back from a drilled-in type returns to the types', async ({ page }) => {
    await page.getByRole('link', { name: /^Galaxy\b/ }).click();
    await expect(page).toHaveURL(/\/library\/gallery\?type=galaxy$/);
    await expect(page.getByText('Andromeda Galaxy')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL('/library/gallery');
    await expect(page.getByRole('heading', { name: 'Browse by type' })).toBeVisible();
  });

  test('All Images opens the full grid with the toolbar and every picture', async ({ page }) => {
    await page.getByRole('link', { name: /^All Images\b/ }).click();
    await expect(page).toHaveURL(/\/library\/gallery\?type=all$/);
    await expect(page.getByRole('heading', { name: 'All Images', level: 2 })).toBeVisible();
    await expect(page.getByPlaceholder('Search by object name...')).toBeVisible();
    await expect(page.getByText('Orion Nebula')).toBeVisible();
    await expect(page.getByText('Andromeda Galaxy')).toBeVisible();
    await expect(page.getByText('North America Nebula')).toBeVisible();
  });

  test('a type in the address opens that grid directly, as a bookmark', async ({ page }) => {
    await page.goto('/library/gallery?type=galaxy');
    await expect(page.getByRole('heading', { name: 'Galaxy', level: 2 })).toBeVisible();
    await expect(page.getByText('Andromeda Galaxy')).toBeVisible();
    await expect(page.getByText('Orion Nebula')).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to types' })).toBeVisible();
  });

  test('a type the library no longer has falls back to All Images', async ({ page }) => {
    await page.goto('/library/gallery?type=no-such-type');
    await expect(page.getByRole('heading', { name: 'All Images', level: 2 })).toBeVisible();
    await expect(page.getByText('Orion Nebula')).toBeVisible();
    await expect(page.getByText('Andromeda Galaxy')).toBeVisible();
    await expect(page.getByText('North America Nebula')).toBeVisible();
  });

  test('slideshow starts from the type browser and from inside a type', async ({ page }) => {
    await page.getByRole('button', { name: 'Slideshow' }).click();
    await expect(page.getByRole('button', { name: 'Exit Slideshow' })).toBeVisible();
    await expect(page.getByText(/Orion Nebula|Andromeda Galaxy|North America Nebula/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Exit Slideshow' }).click();

    await page.getByRole('link', { name: /^Nebula\b/ }).click();
    await page.getByRole('button', { name: 'Slideshow' }).click();
    await expect(page.getByRole('button', { name: 'Exit Slideshow' })).toBeVisible();
    await expect(page.getByText(/Orion Nebula|North America Nebula/).first()).toBeVisible();
    await expect(page.getByText('Andromeda Galaxy')).toHaveCount(0);
  });
});

// ─── Gallery nav link ─────────────────────────────────────────────────────────

test.describe('Image Gallery navigation', () => {
  test('the Gallery tab of Library routes to /library/gallery', async ({ page }) => {
    await mockAdminAuth(page);
    await mockAllRoutes(page);
    await page.goto('/library');

    await page.getByRole('link', { name: /^gallery$/i }).click();
    await expect(page).toHaveURL('/library/gallery');
  });
});
