import { test, expect } from '@playwright/test';
import { MOCK, mockAllRoutes, ok, json } from './fixtures/mocks';
import { EARLY_EVENING, mockLateNight } from './fixtures/lateNight';
import { lstHours } from '../../src/lib/altaz';

// The planner is a split-pane layout: a searchable object library on the left
// and a dusk-to-dawn schedule timeline on the right. Targets are dragged from
// the library onto the timeline. These tests cover the library pane, the
// details modal, and the below-horizon search backfill.
test.describe('Planner Page', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/planner');
  });

  test('shows page heading', async ({ page }) => {
    await expect(page.getByRole('heading', { name: /planner/i })).toBeVisible();
  });

  test('lists tonight\'s observable targets in the library', async ({ page }) => {
    await expect(page.getByText('Orion Nebula').first()).toBeVisible();
    await expect(page.getByText('Pleiades').first()).toBeVisible();
    await expect(page.getByText('Whirlpool Galaxy').first()).toBeVisible();
  });

  test('shows the search box and filter controls', async ({ page }) => {
    await expect(page.getByPlaceholder(/search/i)).toBeVisible();
    for (const label of ['All', 'Galaxies', 'Nebulas', 'Clusters']) {
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    // Hide blocked, the sort order and the scope (wishlist / not imaged) live in the View menu.
    await page.getByRole('button', { name: /view options/i }).click();
    await expect(page.getByRole('menuitemcheckbox', { name: /hide blocked/i })).toBeVisible();
    await expect(page.getByRole('menuitemradio', { name: /not imaged yet/i })).toBeVisible();
    await expect(page.getByRole('menuitemradio', { name: /wishlist/i })).toBeVisible();
  });

  test('search narrows the library to matching targets', async ({ page }) => {
    await page.getByPlaceholder(/search/i).fill('Pleiades');
    // The target list only: the empty night offers suggestions of its own, which do not follow the list's search.
    await expect(page.locator('[data-planner-drag="Pleiades"]')).toBeVisible();
    await expect(page.locator('[data-planner-drag="Orion Nebula"]')).toHaveCount(0);
    await expect(page.locator('[data-planner-drag="Whirlpool Galaxy"]')).toHaveCount(0);
  });

  test('galaxies filter shows only galaxies', async ({ page }) => {
    await page.getByRole('button', { name: 'Galaxies', exact: true }).click();
    // The target list only: the empty night offers suggestions of its own, which do not follow the list's filter.
    await expect(page.locator('[data-planner-drag="Whirlpool Galaxy"]')).toBeVisible();
    await expect(page.locator('[data-planner-drag="Orion Nebula"]')).toHaveCount(0);
  });

  test('observable targets are draggable onto the timeline', async ({ page }) => {
    // The row itself is what drags. There is no separate handle.
    await expect(page.locator('[data-planner-drag="Orion Nebula"]')).toBeVisible();
  });

  test('opens the object details modal from a library row', async ({ page }) => {
    await page.getByRole('button', { name: 'Show details for Orion Nebula', exact: true }).click();
    // The reference photo is rendered with a translated alt and no visible
    // "Reference image" label (same compact treatment as
    // WishlistObjectModal/CatalogObjectModal), so match it by accessible name.
    await expect(page.getByRole('img', { name: /reference image/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /close details/i })).toBeVisible();
  });

  // Tonight's curve alone can't tell a target that is low tonight from one
  // that is never up: the card also carries the catalog's 12-month chart.
  test('the details modal shows the best months of the year', async ({ page }) => {
    await page.getByRole('button', { name: 'Show details for Orion Nebula', exact: true }).click();
    await expect(page.getByRole('img', { name: 'Max altitude during darkness, next 12 months' })).toBeVisible();
    await expect(page.getByText(/^Best: /)).toBeVisible();
  });

  test('optimizes two blocks into one back-to-back run, and undoes it', async ({ page }) => {
    const now = Date.now();
    const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
    let sessions = [
      {
        id: 1, objectId: 'M42', objectName: 'Orion Nebula', ra: 5.59, dec: -5.39,
        startTime: at(1), endTime: at(2.5), notes: '', framingSetup: null,
        createdAt: at(0), updatedAt: at(0),
      },
      {
        id: 2, objectId: 'M31', objectName: 'Andromeda Galaxy', ra: 0.71, dec: 41.27,
        startTime: at(4), endTime: at(5.5), notes: '', framingSetup: null,
        createdAt: at(0), updatedAt: at(0),
      },
    ];
    const patches: { id: number; startTime?: string; endTime?: string }[] = [];

    await page.route('**/api/planned-sessions**', async route => {
      const request = route.request();
      if (request.method() === 'GET') {
        await route.fulfill(json(ok(sessions)));
        return;
      }
      const id = Number(new URL(request.url()).pathname.split('/').pop());
      const patch = request.postDataJSON() as { startTime?: string; endTime?: string };
      patches.push({ id, ...patch });
      sessions = sessions.map(s => (s.id === id ? { ...s, ...patch } : s));
      await route.fulfill(json(ok(sessions.find(s => s.id === id))));
    });
    await page.reload();

    // Before anything is optimized the two blocks leave a gap between them.
    const optimize = page.getByRole('button', { name: 'Optimize plan' });
    await expect(optimize).toBeEnabled();
    await optimize.click();
    await expect(page.getByText(/Packed into/)).toBeVisible();

    const moved = [...patches].sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? ''));
    expect(moved).toHaveLength(2);
    expect(moved[1].startTime).toBe(moved[0].endTime);

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText(/Packed into/)).toBeHidden();
    const restored = patches.slice(2);
    expect(restored).toHaveLength(2);
    expect(restored.find(p => p.id === 1)?.startTime).toBe(at(1));
  });

  // Each row carries its own night on the schedule's clock, so two targets compare without opening either.
  test('a library row shows when the target is up tonight', async ({ page }) => {
    const bars = page.locator('[data-night-bar]');
    await expect(bars.first()).toBeVisible();
    expect(await bars.count()).toBeGreaterThan(1);
  });

  // The chevron on a library row expands a condensed altitude chart inline,
  // as an alternative to opening the full details modal. Distinct from the
  // modal's own chart (covered by "scrubbing the altitude chart..." below):
  // this one lives in the row itself and several can be open at once.
  test.describe('library row altitude chevron', () => {
    test('expands an inline altitude chart without opening the details modal', async ({ page }) => {
      await expect(page.locator('svg.cursor-crosshair')).toHaveCount(0);

      await page.getByRole('button', { name: 'Show altitude and filters for Orion Nebula', exact: true }).click();

      await expect(page.locator('svg.cursor-crosshair')).toHaveCount(1);
      await expect(page.getByRole('dialog')).not.toBeVisible();
    });

    test('is a toggle: clicking again collapses the chart', async ({ page }) => {
      const toggle = page.getByRole('button', { name: 'Show altitude and filters for Orion Nebula', exact: true });
      await toggle.click();
      await expect(page.locator('svg.cursor-crosshair')).toHaveCount(1);

      await page.getByRole('button', { name: 'Hide altitude and filters for Orion Nebula', exact: true }).click();
      await expect(page.locator('svg.cursor-crosshair')).toHaveCount(0);
    });

    test('expanding one row leaves the others collapsed', async ({ page }) => {
      await page.getByRole('button', { name: 'Show altitude and filters for Orion Nebula', exact: true }).click();
      await expect(page.locator('svg.cursor-crosshair')).toHaveCount(1);

      await page.getByRole('button', { name: 'Show altitude and filters for Pleiades', exact: true }).click();
      await expect(page.locator('svg.cursor-crosshair')).toHaveCount(2);

      await page.getByRole('button', { name: 'Hide altitude and filters for Orion Nebula', exact: true }).click();
      await expect(page.locator('svg.cursor-crosshair')).toHaveCount(1);
      // Pleiades' chart is the one still open.
      await expect(page.getByRole('button', { name: 'Hide altitude and filters for Pleiades', exact: true })).toBeVisible();
    });
  });

  // Scrubbing the altitude chart drives the sky tracker's moment, and the
  // caption under the chart swaps between the short scrubbed wording and the
  // longer "(highest tonight)" default. Both states have to occupy the same
  // height: this modal is vertically centered, so a line of difference there
  // slid the whole dialog up and down under the cursor while scrubbing.
  test('scrubbing the altitude chart does not move the details modal', async ({ page }) => {
    // Tall enough that the modal is not already clamped to its 92vh ceiling,
    // where the body scrolls and would hide the shift.
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.getByRole('button', { name: 'Show details for Orion Nebula', exact: true }).click();
    const panel = page.locator('div.relative.flex.flex-col.rounded-3xl.max-w-3xl');
    await expect(panel).toBeVisible();

    const rest = await panel.boundingBox();
    expect(rest).not.toBeNull();

    const chart = panel.locator('svg.cursor-crosshair').first();
    const chartBox = await chart.boundingBox();
    expect(chartBox).not.toBeNull();
    await page.mouse.move(chartBox!.x + chartBox!.width * 0.5, chartBox!.y + chartBox!.height * 0.5);

    // The caption did switch to the scrubbed wording ("Shown at 03:00 · drag…";
    // the default variant reads "Shown at 03:00 (highest tonight) · drag…")...
    await expect(page.getByText(/Shown at \d{1,2}:\d{2}( ?[AP]M)? · drag the chart/)).toBeVisible();

    // ...and the modal's box is unchanged.
    const scrubbed = await panel.boundingBox();
    expect(Math.abs(scrubbed!.height - rest!.height)).toBeLessThan(1);
    expect(Math.abs(scrubbed!.y - rest!.y)).toBeLessThan(1);
  });

  test('shows the moon summary, and no visible-sky button on the page', async ({ page }) => {
    // The Moon is a small picture with its illumination beside the verdict.
    // (The wide-screen night picker holds a second copy, hidden at this width.)
    await expect(page.getByText(/42% lit/i).locator('visible=true')).toBeVisible();
    // The visible-sky mask is a property of the observing site, so it is edited
    // in Settings, Sites, and not from the planner.
    await expect(page.getByRole('button', { name: /visible sky/i })).toHaveCount(0);
  });

  // The planner reads the same forecast the Sky Forecast page does, and shows
  // the full hour-by-hour picture in a popup rather than sending you to
  // another page for it.
  test.describe('night weather popup', () => {
    test('the rating opens the full forecast for the night', async ({ page }) => {
      await page.getByRole('button', { name: /open the hour-by-hour forecast/i }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(/imaging window/i)).toBeVisible();
      // "Best window" for a clear stretch, "Best hour" when there is none.
      await expect(dialog.getByText(/best (window|hour)/i)).toBeVisible();
    });

    test('an hour on the weather gutter opens its breakdown', async ({ page }) => {
      await page.locator('button[aria-label^="Forecast for"]').nth(4).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      // Landing on an hour means its score breakdown is already open.
      await expect(dialog.getByText('Upper wind', { exact: true })).toBeVisible();
    });

    test('the popup closes again', async ({ page }) => {
      await page.getByRole('button', { name: /open the hour-by-hour forecast/i }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.getByRole('button', { name: /close weather/i }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
    });
  });

  // The feature under test: an object that never clears the horizon tonight is
  // dropped from /planner/tonight, but a search must still surface it from the
  // full catalog as a dimmed, non-draggable "not observable" row.
  test.describe('below-horizon search backfill', () => {
    test('surfaces a below-horizon object under a "not observable" heading', async ({ page }) => {
      await page.getByPlaceholder(/search/i).fill('Tucanae');
      await expect(page.getByText(/not observable on this night/i)).toBeVisible();
      await expect(page.getByText('47 Tucanae')).toBeVisible();
    });

    test('the below-horizon row is not draggable', async ({ page }) => {
      await page.getByPlaceholder(/search/i).fill('Tucanae');
      await expect(page.getByText('47 Tucanae')).toBeVisible();
      await expect(
        page.locator('[data-planner-drag]', { hasText: '47 Tucanae' }),
      ).toHaveCount(0);
    });

    test('the below-horizon row still opens details', async ({ page }) => {
      await page.getByPlaceholder(/search/i).fill('Tucanae');
      await page.getByRole('button', { name: 'Show details for 47 Tucanae', exact: true }).click();
      // The reference photo is rendered with a translated alt and no visible
    // "Reference image" label (same compact treatment as
    // WishlistObjectModal/CatalogObjectModal), so match it by accessible name.
    await expect(page.getByRole('img', { name: /reference image/i })).toBeVisible();
    });
  });

  test('the night bar is one row with no expand control', async ({ page }) => {
    // The title stays for screen readers and the verdict is on the row.
    await expect(page.getByRole('heading', { name: 'Planner', level: 1 })).toBeAttached();
    await expect(page.getByRole('button', { name: 'Expand header', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Collapse header', exact: true })).toHaveCount(0);
  });

  test('an empty night has no start-up row, and sharing waits for a plan', async ({ page }) => {
    await expect(page.getByText('Nothing planned for this night yet.')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeDisabled();
    // No "More" menu any more: nothing to copy here, so no copy button either.
    await expect(page.getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /copy last night/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Copy from previous night' })).toBeDisabled();
  });

  test('an empty night offers to copy the previous night inside the gap', async ({ page }) => {
    const DAY = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const prevStart = new Date(now - 23 * 3_600_000);
    const prevEnd = new Date(now - 21 * 3_600_000);
    const prev = {
      id: 1, objectId: 'M42', objectName: 'Orion Nebula', ra: 5.59, dec: -5.39,
      startTime: prevStart.toISOString(), endTime: prevEnd.toISOString(),
      notes: '', framingSetup: null, filterBand: 'broadband', filter: 'LP',
      createdAt: prevStart.toISOString(), updatedAt: prevStart.toISOString(),
    };
    let created: { objectId: string; startTime: string; endTime: string; filterBand?: string | null; filter?: string | null } | null = null;
    await page.route('**/api/planned-sessions**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'POST') {
        created = request.postDataJSON();
        await route.fulfill(json(ok({ id: 2, ...created, notes: '', framingSetup: null, createdAt: prevStart.toISOString(), updatedAt: prevStart.toISOString() })));
        return;
      }
      if (request.method() !== 'GET') {
        await route.fulfill(json(ok({})));
        return;
      }
      const from = new Date(url.searchParams.get('from') ?? 0).getTime();
      const to = new Date(url.searchParams.get('to') ?? 0).getTime();
      const inRange = created
        ? [prev, { ...prev, id: 2, ...created }]
        : [prev];
      await route.fulfill(json(ok(inRange.filter(s => new Date(s.startTime).getTime() < to && new Date(s.endTime).getTime() > from))));
    });
    await page.reload();

    const copy = page.getByRole('button', { name: 'Copy from previous night' });
    await expect(copy).toBeVisible();
    await copy.click();
    await expect.poll(() => created).not.toBeNull();
    expect(created!.objectId).toBe('M42');
    expect(new Date(created!.startTime).getTime()).toBe(prevStart.getTime() + DAY);
    expect(new Date(created!.endTime).getTime()).toBe(prevEnd.getTime() + DAY);
    expect(created!.filterBand).toBe('broadband');
    expect(created!.filter).toBe('LP');
  });

  test('a planned night puts copy and share in the schedule header', async ({ page }) => {
    const now = new Date().toISOString();
    await page.route('**/api/planned-sessions**', route => {
      if (route.request().method() !== 'GET') return route.fulfill(json(ok({ id: 1 })));
      return route.fulfill(json(ok([{
        id: 1, objectId: 'M42', objectName: 'Orion Nebula', ra: 83.8, dec: -5.4,
        startTime: now, endTime: now, notes: '', framingSetup: null, createdAt: now, updatedAt: now,
      }])));
    });
    await page.reload();
    await expect(page.getByRole('button', { name: /copy last night/i })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeEnabled();
  });

  // At this width the summary and the buttons do not fit on one line. The buttons stay at the top right.
  test('the plan buttons stay at the top right of the schedule', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 850 });
    const start = new Date(Date.now() + 3_600_000).toISOString();
    const end = new Date(Date.now() + 2 * 3_600_000).toISOString();
    await page.route('**/api/planned-sessions**', route => route.fulfill(json(ok([{
      id: 1, objectId: 'M42', objectName: 'Orion Nebula', ra: 5.59, dec: -5.39,
      startTime: start, endTime: end, notes: '', framingSetup: null, createdAt: start, updatedAt: start,
    }]))));
    await page.reload();

    const share = page.getByRole('button', { name: 'Share', exact: true });
    await expect(share).toBeVisible();
    const meter = (await page.getByRole('progressbar', { name: 'Night schedule' }).boundingBox())!;
    const button = (await share.boundingBox())!;
    const pane = (await page.getByTestId('schedule-drop-zone').boundingBox())!;
    expect(Math.abs((button.y + button.height / 2) - (meter.y + meter.height / 2))).toBeLessThan(16);
    expect(pane.x + pane.width - (button.x + button.width)).toBeLessThan(40);
  });

  test.describe('meridian flip', () => {
    // The mocked night runs from an hour ago to eight hours from now; the block sits inside it, and the target's
    // right ascension is the local sidereal time at the block's middle, so it crosses the meridian there.
    async function planBlock(page: import('@playwright/test').Page, kind: 'asiair' | 'seestar-s50') {
      const start = new Date(Date.now() + 60 * 60_000);
      const end = new Date(Date.now() + 240 * 60_000);
      const middle = new Date((start.getTime() + end.getTime()) / 2);
      const ra = lstHours(middle, -122.42);
      await page.route('**/api/telescopes', r => r.fulfill(json(ok([{
        id: 'rig-1', name: 'Garden rig', model: 'ASIAIR', hostname: '', kind, color: '#06b6d4', archivedAt: null,
        isActive: true, opticalConfigs: [], activeOpticalConfigId: null, transports: [],
        rig: { sensorType: 'mono', filters: ['Ha'], mount: null, flipPauseMinutes: null },
      }]))));
      await page.route('**/api/planned-sessions**', route => {
        if (route.request().method() !== 'GET') return route.fulfill(json(ok({ id: 1 })));
        return route.fulfill(json(ok([{
          id: 1, objectId: 'M42', objectName: 'Orion Nebula', ra, dec: -5.4,
          startTime: start.toISOString(), endTime: end.toISOString(), notes: '', framingSetup: null,
          createdAt: start.toISOString(), updatedAt: start.toISOString(),
        }])));
      });
      await page.reload();
    }

    test('an ASIAIR block shows where the target crosses the meridian and the pause it costs', async ({ page }) => {
      await planBlock(page, 'asiair');
      await expect(page.locator('[data-meridian-flip]')).toHaveCount(1);
      await expect(page.getByText(/^Flip \d{1,2}:\d{2}( [AP]M)? · −10 min$/)).toBeVisible();
    });

    test('a smart telescope block has no flip', async ({ page }) => {
      await planBlock(page, 'seestar-s50');
      await expect(page.getByText('Orion Nebula').first()).toBeVisible();
      await expect(page.locator('[data-meridian-flip]')).toHaveCount(0);
    });
  });

  test.describe('comets tab', () => {
    // Tonight's hourly positions: the comet drifts 0.1 h of RA an hour, so a block's position depends on its time.
    function cometData(enabled = true) {
      const t0 = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 3_600_000;
      const tonight = Array.from({ length: 12 }, (_, i) => ({
        t: new Date(t0 + i * 3_600_000).toISOString(), ra: 10 + i * 0.1, dec: 20 + i * 0.05, az: 120 + i * 10, alt: 30 + i, mag: 6.1,
      }));
      const best = new Date(t0 + 4 * 3_600_000).toISOString();
      const night = (dayOffset: number, alt: number, observable: boolean) => ({
        start: new Date(t0 + dayOffset * 86_400_000).toISOString(), end: new Date(t0 + dayOffset * 86_400_000 + 8 * 3_600_000).toISOString(),
        maxAlt: alt, bestTime: best, magnitude: 6.1, ra: 10.4, dec: 20.2, moonIllumination: 30, moonVerdict: 'ok', observable,
      });
      return ok({
        enabled,
        locationSet: true,
        bodies: enabled ? [
          {
            body: { designation: 'C/2023 A3', kind: 'comet', label: 'C/2023 A3 (Tsuchinshan-ATLAS)', source: 'watchlist', libraryObjectId: null },
            status: 'ok', message: null,
            target: {
              id: 'C/2023 A3', ngcName: 'C/2023 A3', name: 'C/2023 A3 (Tsuchinshan-ATLAS)', type: 'Comet', typeCode: 'Comet', constellation: null,
              magnitude: 6.1, majorAxisArcmin: null, ra: 10.4, dec: 20.2, commonNames: ['C/2023 A3 (Tsuchinshan-ATLAS)'], aliases: [],
              altNow: 31, azNow: 130, maxAlt: 41, maxAltTime: best, risesAt: tonight[0].t, setsAt: tonight[11].t,
              isInWishlist: false, isAlreadyImaged: false, libraryObjectId: null,
            },
            nights: [night(0, 41, true), night(1, 43, true)],
            tonight,
          },
          {
            body: { designation: '12P', kind: 'comet', label: '12P/Pons-Brooks', source: 'library', libraryObjectId: '12P_Pons-Brooks' },
            status: 'ok', message: null, target: null, nights: [night(0, 3, false), night(3, 25, true)], tonight: [],
          },
          {
            body: { designation: 'C/2031 L1', kind: 'comet', label: 'C/2031 L1', source: 'watchlist', libraryObjectId: null },
            status: 'ok', message: null, target: null, nights: [night(0, 9, false)],
            tonight: tonight.map((r, i) => ({ ...r, alt: i - 2 })),
          },
          {
            body: { designation: 'C/2099 Y9', kind: 'comet', label: 'C/2099 Y9', source: 'watchlist', libraryObjectId: null },
            status: 'not-found', message: 'Horizons knows no body by that designation', target: null, nights: [], tonight: [],
          },
        ] : [],
      });
    }

    async function openComets(page: import('@playwright/test').Page, enabled = true) {
      const posted: { comets: unknown[]; sessions: Record<string, unknown>[] } = { comets: [], sessions: [] };
      await page.route('**/api/planner/comets**', route => {
        if (route.request().method() === 'POST') {
          posted.comets.push(route.request().postDataJSON());
          return route.fulfill(json(ok({ designation: 'C/2023 A3', kind: 'comet', label: 'C/2023 A3', source: 'watchlist', libraryObjectId: null })));
        }
        return route.fulfill(json(cometData(enabled)));
      });
      await page.route('**/api/planned-sessions**', route => {
        if (route.request().method() === 'POST') {
          posted.sessions.push(route.request().postDataJSON());
          return route.fulfill(json(ok({ id: 77, ...route.request().postDataJSON() })));
        }
        return route.fulfill(json(ok([])));
      });
      await page.reload();
      await page.getByRole('button', { name: 'Comets', exact: true }).click();
      return posted;
    }

    test('a comet\'s card has no 12-month chart: it moves, so tonight\'s position says nothing about the year', async ({ page }) => {
      await openComets(page);
      await page.locator('[data-comet="C/2023 A3"]').getByRole('button', { name: /show details/i }).click();
      await expect(page.getByRole('button', { name: /close details/i })).toBeVisible();
      await expect(page.getByRole('img', { name: 'Max altitude during darkness, next 12 months' })).toHaveCount(0);
    });

    test('lists tonight, the next nights, and what Horizons does not know; only comets in the list', async ({ page }) => {
      await openComets(page);
      const panel = page.locator('[data-comets-panel]');
      await expect(panel.locator('[data-comet="C/2023 A3"]')).toContainText(/Tonight: up to 41° at \d{1,2}:\d{2}( [AP]M)?, magnitude 6\.1/);
      await expect(panel.locator('[data-comet="12P"]')).toContainText('Not high enough tonight. Next:');
      await expect(panel.locator('[data-comet="12P"]').getByRole('link', { name: 'In your library' })).toHaveAttribute('href', '/object/12P_Pons-Brooks');
      await expect(panel.locator('[data-comet="C/2099 Y9"]')).toContainText('JPL Horizons knows no body by that designation.');
      await expect(page.locator('button[aria-label="Add C/2023 A3 (Tsuchinshan-ATLAS) to the schedule"]')).toBeVisible();
      // The library list shows only comets (an empty night's suggestions below the timeline still name M42).
      await expect(page.locator('button[aria-label="Add Orion Nebula to the schedule"]')).toHaveCount(0);
    });

    test('the card itself is dragged and added, with no second row for the same comet', async ({ page }) => {
      const posted = await openComets(page);
      const card = page.locator('[data-comet="C/2023 A3"]');
      await expect(card).toHaveAttribute('data-planner-drag', /C\/2023 A3/);
      await expect(page.locator('[data-planner-drag*="C/2023 A3"]')).toHaveCount(1);
      await card.getByRole('button', { name: /Add C\/2023 A3.* to the schedule/ }).click();
      await expect.poll(() => posted.sessions.length).toBe(1);
    });

    test('a comet too low tonight can still be dragged onto the timeline; one without a position cannot', async ({ page }) => {
      const posted = await openComets(page);
      await expect(page.locator('[data-comet="C/2099 Y9"][data-planner-drag]')).toHaveCount(0);
      const card = page.locator('[data-comet="C/2031 L1"]');
      await expect(card).toHaveAttribute('data-planner-drag', /C\/2031 L1/);
      const from = (await card.getByText('C/2031 L1').first().boundingBox())!;
      await page.mouse.move(from.x + 5, from.y + 5);
      await page.mouse.down();
      await page.mouse.move(from.x + 700, 450, { steps: 12 });
      await page.mouse.up();
      await expect.poll(() => posted.sessions.length).toBe(1);
      expect(posted.sessions[0]).toMatchObject({ objectId: 'C/2031 L1' });
    });

    test('the main search narrows the comet cards, and the count is the cards', async ({ page }) => {
      await openComets(page);
      await expect(page.getByText('4 matches', { exact: true })).toBeVisible();
      await page.getByRole('textbox', { name: /Search or add: 12P/ }).fill('2031');
      await expect(page.locator('[data-comet="C/2031 L1"]')).toBeVisible();
      await expect(page.locator('[data-comet="C/2023 A3"]')).toHaveCount(0);
      await expect(page.getByText('1 match', { exact: true })).toBeVisible();
    });

    test('adds a comet from the one search box, by button or Enter', async ({ page }) => {
      const posted = await openComets(page);
      // One text box in the target list, which says what typing here can do.
      await expect(page.locator('[data-comets-panel] input')).toHaveCount(0);
      const box = page.getByRole('textbox', { name: /Search or add: 12P/ });
      await expect(page.locator('[data-comets-panel]')).toContainText('Comets in your library appear here.');
      await box.fill('29P');
      await page.getByRole('button', { name: 'Add “29P”' }).click();
      await expect.poll(() => posted.comets.length).toBe(1);
      expect(posted.comets[0]).toEqual({ input: '29P' });
      await expect(box).toHaveValue('');
      await box.fill('4 Vesta');
      await box.press('Enter');
      await expect.poll(() => posted.comets.length).toBe(2);
      expect(posted.comets[1]).toEqual({ input: '4 Vesta' });
    });

    test('keeps the text and says so when JPL knows no such body', async ({ page }) => {
      await openComets(page);
      await page.route('**/api/planner/comets', route => (route.request().method() === 'POST'
        ? route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ ok: false, data: null, error: { code: 'NOT_FOUND', message: 'Horizons knows no body by that designation' } }) })
        : route.fallback()));
      const box = page.getByRole('textbox', { name: /Search or add: 12P/ });
      await box.fill('pdf');
      await page.getByRole('button', { name: 'Add “pdf”' }).click();
      await expect(page.getByRole('alert')).toHaveText('JPL Horizons knows no body by that designation.');
      await expect(box).toHaveValue('pdf');
    });

    test('offers no add for a comet already listed, however it is typed', async ({ page }) => {
      const posted = await openComets(page);
      const box = page.getByRole('textbox', { name: /Search or add: 12P/ });
      await box.fill('c/2031l1');
      await expect(page.locator('[data-comet="C/2031 L1"]')).toBeVisible();
      await expect(page.getByRole('button', { name: /^Add “/ })).toHaveCount(0);
      await box.press('Enter');
      expect(posted.comets).toHaveLength(0);
    });

    test("a comet's block takes the comet's position at the block's middle", async ({ page }) => {
      const posted = await openComets(page);
      await page.locator('button[aria-label="Add C/2023 A3 (Tsuchinshan-ATLAS) to the schedule"]').click();
      await expect.poll(() => posted.sessions.length).toBe(1);
      const block = posted.sessions[0] as { ra: number; dec: number; startTime: string; endTime: string };
      const t0 = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 3_600_000;
      const middle = (new Date(block.startTime).getTime() + new Date(block.endTime).getTime()) / 2;
      const hours = (middle - t0) / 3_600_000;
      expect(block.ra).toBeCloseTo(10 + hours * 0.1, 3);
      expect(block.dec).toBeCloseTo(20 + hours * 0.05, 3);
    });

    test("Optimize plan puts a moved comet block at the comet's new position, and Undo puts it back", async ({ page }) => {
      const t0 = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 3_600_000;
      const at = (hours: number) => new Date(t0 + hours * 3_600_000).toISOString();
      // Two comet blocks and M42, all apart. Packed back to back, at most one of the three can stay where it is, so a comet
      // block always moves. Which one depends on the time of day: with a single comet block, often only M42 moved.
      const cometBlock = (id: number, hour: number) => ({
        id, objectId: 'C/2023 A3', objectName: 'C/2023 A3 (Tsuchinshan-ATLAS)', ra: 10 + (hour + 0.5) * 0.1, dec: 20 + (hour + 0.5) * 0.05,
        startTime: at(hour), endTime: at(hour + 1), notes: '', framingSetup: null, createdAt: at(0), updatedAt: at(0),
      });
      const original = [cometBlock(2, 5), cometBlock(3, 8)];
      let sessions = [
        { id: 1, objectId: 'M42', objectName: 'Orion Nebula', ra: 5.59, dec: -5.39, startTime: at(2), endTime: at(3), notes: '', framingSetup: null, createdAt: at(0), updatedAt: at(0) },
        ...original,
      ];
      const patches: { id: number; startTime?: string; endTime?: string; ra?: number; dec?: number }[] = [];
      await page.route('**/api/planner/comets**', route => route.fulfill(json(cometData())));
      await page.route('**/api/planned-sessions**', async route => {
        const request = route.request();
        if (request.method() === 'GET') return route.fulfill(json(ok(sessions)));
        const id = Number(new URL(request.url()).pathname.split('/').pop());
        const patch = request.postDataJSON() as (typeof patches)[number];
        patches.push({ id, ...patch });
        sessions = sessions.map(s => (s.id === id ? { ...s, ...patch } : s));
        return route.fulfill(json(ok(sessions.find(s => s.id === id))));
      });
      await page.reload();

      await page.getByRole('button', { name: 'Optimize plan' }).click();
      await expect(page.getByText(/Packed into/)).toBeVisible();
      const moved = patches.filter(p => p.id !== 1);
      expect(moved.length).toBeGreaterThan(0);
      for (const comet of moved) {
        const hours = ((new Date(comet.startTime!).getTime() + new Date(comet.endTime!).getTime()) / 2 - t0) / 3_600_000;
        expect(comet.ra).toBeCloseTo(10 + hours * 0.1, 3);
        expect(comet.dec).toBeCloseTo(20 + hours * 0.05, 3);
      }
      // A fixed object moves without a position.
      for (const p of patches.filter(q => q.id === 1)) expect(p.ra).toBeUndefined();

      const before = patches.length;
      await page.getByRole('button', { name: 'Undo' }).click();
      await expect(page.getByText(/Packed into/)).toBeHidden();
      for (const comet of moved) {
        const was = original.find(s => s.id === comet.id)!;
        const undone = patches.slice(before).find(p => p.id === comet.id);
        expect(undone).toMatchObject({ startTime: was.startTime, endTime: was.endTime });
        expect(undone!.ra).toBeCloseTo(was.ra, 6);
        expect(undone!.dec).toBeCloseTo(was.dec, 6);
      }
    });

    test('shows the comets after turning the setting on in Settings, without waiting for the cache', async ({ page }) => {
      // The Comets tab is first seen with the setting off (its answer is cached for ten minutes). Saving Settings must
      // make the planner ask again.
      let enabled = false;
      let calls = 0;
      await page.route('**/api/planner/comets**', route => { calls++; return route.fulfill(json(cometData(enabled))); });
      await page.route('**/api/settings', route => {
        if (route.request().method() === 'PUT' || route.request().method() === 'PATCH') enabled = true;
        return route.fulfill(json(ok({ ...MOCK.settings, cometEphemerides: enabled })));
      });
      // Settings -> Planner shows its rows once it has this account's choices.
      await page.route('**/api/preferences/best', route => route.fulfill(json(ok({
        settings: { quality: 'clean', nightStyle: 'deeper', lean: 'none', moonless: 'none', objects: 'famous', goalsBy: 'time', framing: 'normal', avoidMeridian: false, countStacked: false },
        isDefault: true, ruleOn: true,
      }))));
      await page.reload();
      await page.getByRole('button', { name: 'Comets', exact: true }).click();
      await expect(page.locator('[data-comets-panel]')).toContainText('Turn on “Suggest comets and asteroids”');
      const before = calls;

      await page.getByRole('link', { name: /settings/i }).first().click();
      await page.getByRole('button', { name: 'Planner', exact: true }).first().click();
      await page.getByRole('switch', { name: 'Suggest comets and asteroids' }).click();
      await expect.poll(() => enabled).toBe(true);

      await page.getByRole('link', { name: 'Planner', exact: true }).first().click();
      await expect.poll(() => calls, { message: 'the planner asks again for the comets' }).toBeGreaterThan(before);
      await page.getByRole('button', { name: 'Comets', exact: true }).click();
      await expect(page.locator('[data-comet="C/2023 A3"]')).toContainText(/Tonight: up to 41°/);
    });

    test('says how to turn it on when the setting is off', async ({ page }) => {
      await openComets(page, false);
      await expect(page.locator('[data-comets-panel]')).toContainText('Turn on “Suggest comets and asteroids” in Settings → Planner');
      await page.getByRole('textbox', { name: /Search or add: 12P/ }).fill('29P');
      await expect(page.getByRole('button', { name: /^Add “/ })).toHaveCount(0);
    });
  });

  test('the rating key explains the night strip', async ({ page }) => {
    await page.getByRole('button', { name: 'Rating key', exact: true }).click();
    const key = page.getByRole('dialog', { name: 'Rating key' });
    await expect(key).toContainText('Forecast rating');
    await expect(key).toContainText('Blocks planned');
    await expect(key).toContainText('Moon phase');
  });

  test('prompts for location when none is set', async ({ page }) => {
    // locationSet:false makes the planner render the location empty-state
    // instead of the library/timeline panes.
    await page.route('**/api/planner/tonight**', r =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(ok({
          locationSet: false,
          targets: [],
          nightStart: null,
          nightEnd: null,
          timelineStart: null,
          timelineEnd: null,
          moonIllumination: 0,
          moonPhase: 'Unknown',
          observerTimezone: null,
        })),
      }));
    await page.goto('/planner');
    await expect(page.getByText(/location not set/i)).toBeVisible();
  });
});

test.describe('Planner: an empty night offers targets', () => {
  // On a fixed night: a block only goes where the target really is up, so the time of day the suite runs must not matter.
  test.beforeEach(async ({ page }) => {
    await mockLateNight(page, EARLY_EVENING);
    await page.route('**/api/planned-sessions**', r => r.fulfill(json(ok(r.request().method() === 'GET' ? [] : { id: 1 }))));
    await page.goto('/planner');
  });

  test('suggests targets inside the empty stretch and adds one in a click', async ({ page }) => {
    const chip = page.getByRole('button', { name: /^Add M42 - Orion Nebula to the plan$/ });
    await expect(chip).toBeVisible();
    await expect(page.getByText('Suggested')).toBeVisible();

    const created = page.waitForRequest(r => r.url().includes('/api/planned-sessions') && r.method() === 'POST');
    await chip.click();
    const body = (await created).postDataJSON() as { objectId: string };
    expect(body.objectId).toBe('M42');
  });
});
