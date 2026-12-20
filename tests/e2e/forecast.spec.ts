import { test, expect, type Page } from '@playwright/test';
import { mockAllRoutes, MOCK, ok } from './fixtures/mocks';

/** Pin an hour on the night ribbon, which opens the hour detail panel. */
async function pickAnHour(page: Page) {
  const ribbon = page.getByRole('group', { name: /hourly sky conditions/i });
  await ribbon.click({ position: { x: 400, y: 120 } });
  return page;
}

test.describe('Forecast Page', () => {
  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/forecast');
  });

  test('shows page heading', async ({ page }) => {
    await expect(page.getByRole('heading', { name: /sky forecast/i })).toBeVisible();
  });

  test('shows tonight rating as the headline', async ({ page }) => {
    await expect(
      page.getByRole('heading', { name: /^(ideal|great|good|fair|poor|bad)$/i })
    ).toBeVisible();
  });

  test('shows the key times for tonight', async ({ page }) => {
    await expect(page.getByText('Dark hours')).toBeVisible();
    await expect(page.getByText('Sunset')).toBeVisible();
    await expect(page.getByText('Sunrise')).toBeVisible();
    await expect(page.getByText('Best window')).toBeVisible();
  });

  test('says which night it is, in dates', async ({ page }) => {
    // "TONIGHT · Tue Nov 3 → Wed Nov 4": the evening it begins and the morning it ends.
    await expect(page.getByText(/Tonight · \w{3},? \w{3} \d+ → \w{3},? \w{3} \d+/i).first()).toBeVisible();
    // The sunrise and sunset cards name their weekday too.
    await expect(page.getByText(/^Sunset · \w{3}/i)).toBeVisible();
    await expect(page.getByText(/^Sunrise · \w{3}/i)).toBeVisible();
  });

  test('shows moon phase and illumination', async ({ page }) => {
    await expect(page.getByText(MOCK.forecast.tonight.moonPhase)).toBeVisible();
    // Exact: the page also renders a summary line ("Moon 50% illuminated. Up
    // from 7:45 PM to 2:15 AM."), so the previous loose /50% illuminated/i
    // matched two elements and tripped Playwright's strict mode.
    await expect(page.getByText('50% illuminated', { exact: true })).toBeVisible();
  });

  test('renders the night ribbon', async ({ page }) => {
    await expect(page.getByRole('group', { name: /hourly sky conditions/i })).toBeVisible();
    await expect(page.getByRole('img', { name: /tonight's sky conditions/i })).toBeVisible();
  });

  test('night ribbon labels hours across the night', async ({ page }) => {
    const ribbon = page.getByRole('group', { name: /hourly sky conditions/i });
    // Hour labels are SVG text like "7PM" / "1AM" on the rail below the chart.
    await expect(ribbon.locator('text').filter({ hasText: /^\d{1,2}(AM|PM)$/ }).first()).toBeVisible();
  });

  test('picking an hour opens its breakdown', async ({ page }) => {
    await pickAnHour(page);
    // Scoped to the detail panel: "Clouds" also appears on the outlook cards.
    const detail = page.getByRole('region', { name: /conditions at/i });
    await expect(detail.getByText('Clouds')).toBeVisible();
    await expect(detail.getByText('Seeing')).toBeVisible();
    await expect(detail.getByText('Transparency')).toBeVisible();
    await expect(detail.getByText('Moon')).toBeVisible();
    await expect(page.getByRole('button', { name: /close hour detail/i })).toBeVisible();
  });

  test('hour breakdown closes again', async ({ page }) => {
    await pickAnHour(page);
    const close = page.getByRole('button', { name: /close hour detail/i });
    await close.click();
    await expect(close).toBeHidden();
  });

  test('night ribbon is keyboard navigable', async ({ page }) => {
    const ribbon = page.getByRole('group', { name: /hourly sky conditions/i });
    await ribbon.focus();
    await page.keyboard.press('ArrowRight');
    // Stepping with the keyboard selects an hour, which opens the detail panel.
    await expect(page.getByRole('button', { name: /close hour detail/i })).toBeVisible();
  });

  test('shows the nights ahead with wind and humidity', async ({ page }) => {
    await page.getByRole('tab', { name: 'Nights ahead' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Nights ahead' })).toBeVisible();
    await expect(page.getByText('Wind').first()).toBeVisible();
    await expect(page.getByText('Humidity').first()).toBeVisible();
    await expect(page.getByText('Precip').first()).toBeVisible();
  });

  test('does not repeat tonight in the outlook', async ({ page }) => {
    await page.getByRole('tab', { name: 'Nights ahead' }).click();
    // Tonight owns the hero, so the outlook starts at the next night.
    const cards = page.getByText(/cloud cover through the night/i);
    await expect(cards).toHaveCount(MOCK.forecast.nightRatings.length - 1);
  });

  test('shows the observing site used for the forecast', async ({ page }) => {
    await expect(page.getByText(MOCK.sites[0].name).first()).toBeVisible();
  });

  test('shows the rating legend and data source', async ({ page }) => {
    await page.getByText('Hour by hour').click();
    await expect(page.getByText(/85\+ ideal/i)).toBeVisible();
    await expect(page.getByText(/source: open-meteo/i)).toBeVisible();
  });

  test('shows no-location warning when the site has no coordinates', async ({ page }) => {
    const siteWithoutCoords = { ...MOCK.sites[0], latitude: null, longitude: null };
    await page.route('**/api/sites', r => r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ok([siteWithoutCoords])),
    }));
    await page.route('**/api/sites/active', r => r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ok(siteWithoutCoords)),
    }));
    await page.goto('/forecast');
    await expect(page.getByText(/location not set/i)).toBeVisible({ timeout: 5000 });
  });

  test('forecast error state shows helpful message', async ({ page }) => {
    await page.route('**/api/forecast**', r =>
      r.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: { code: 'FORECAST_UNAVAILABLE', message: 'Service unavailable' } }),
      }));
    await page.goto('/forecast');
    await expect(page.getByText(/error|unavailable|failed/i)).toBeVisible({ timeout: 5000 });
  });

  test('planner link is accessible from forecast page', async ({ page }) => {
    await expect(
      page.getByRole('link', { name: /planner/i })
        .or(page.locator('a[href="/planner"]'))
    ).toBeVisible();
  });
});

test.describe('Forecast Page: two-week outlook', () => {
  test('shows the two-week outlook from ensembles', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/forecast');
    await page.getByRole('tab', { name: 'Nights ahead' }).click();
    const outlook = page.getByRole('region', { name: /two weeks ahead/i });
    await expect(outlook).toBeVisible();
    await expect(outlook.getByText(/103 model runs/)).toBeVisible();
    // One bar per night, each named with its date and odds for screen readers.
    await expect(outlook.getByRole('button')).toHaveCount(MOCK.outlook.nights.length);
    // The detail line follows the bar under the pointer.
    await outlook.getByRole('button').nth(2).hover();
    await expect(outlook.getByText(/92% of runs clear \(95\/103/)).toBeVisible();
  });

  test('a broken outlook leaves the rest of the page standing', async ({ page }) => {
    await mockAllRoutes(page);
    await page.route('**/api/forecast/outlook**', r => r.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'OUTLOOK_UNAVAILABLE', message: 'down' } }) }));
    await page.goto('/forecast');
    await page.getByRole('tab', { name: 'Nights ahead' }).click();
    await expect(page.getByRole('heading', { name: /sky forecast/i })).toBeVisible();
    await expect(page.getByText(/long-range outlook is not available/i)).toBeVisible();
  });
});

test.describe('Forecast Page: ISS passes', () => {
  /** Two visible passes tonight, the second fading into Earth's shadow. */
  function passes(stale = false) {
    const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    const point = (t: string, az: number, alt: number) => ({ t, az, alt });
    const pass = (h: number, endsInShadow: boolean) => ({
      rise: point(at(h), 250, 10), peak: point(at(h + 0.05), 180, 62), set: point(at(h + 0.1), 100, 10),
      visible: { start: point(at(h), 250, 10), peak: point(at(h + 0.05), 180, 62), end: point(at(h + 0.1), 100, 10) },
      magnitude: -3.4, endsInShadow, startsInShadow: false,
    });
    return ok({
      site: { id: 'site-1', name: 'Backyard', latitude: 37.77, longitude: -122.42, timezone: 'America/Los_Angeles' },
      tle: { epoch: at(-20), ageHours: stale ? 100 : 20, stale, source: 'iss' },
      minAltitude: 10,
      passes: [pass(2, false), pass(26, true)],
    });
  }

  test('lists the visible passes: when, from where, how high, how bright, and the one fading into shadow', async ({ page }) => {
    await mockAllRoutes(page);
    await page.route('**/api/sky-events/iss-passes**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(passes()) }));
    await page.goto('/forecast');
    await page.getByRole('tab', { name: 'Sky events' }).click();
    const section = page.locator('[data-iss-passes]');
    await expect(section.getByRole('heading', { name: 'ISS passes' })).toBeVisible();
    await expect(section.locator('[data-iss-pass]')).toHaveCount(2);
    await expect(section.locator('[data-iss-pass]').first()).toContainText('From west, up to 62° in the south, to east');
    await expect(section.locator('[data-iss-pass]').first()).toContainText('Magnitude -3.4');
    await expect(section.getByText('Fades into shadow')).toHaveCount(1);
    await expect(section).toContainText('Orbit data from CelesTrak, 20 h old.');
  });

  test('warns when the orbit data is old', async ({ page }) => {
    await mockAllRoutes(page);
    await page.route('**/api/sky-events/iss-passes**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(passes(true)) }));
    await page.goto('/forecast');
    await page.getByRole('tab', { name: 'Sky events' }).click();
    await expect(page.locator('[data-iss-passes]')).toContainText('The orbit data is 4 days old: times may be minutes off.');
  });
});

test.describe('Forecast Page: ISS transits', () => {
  /** A lunar transit with the site in the band, and a solar one 12 km to the north-west. */
  function transits() {
    const at = (h: number) => new Date(Date.now() + h * 3_600_000);
    const line = (h: number, dLat: number, dLon: number) => Array.from({ length: 21 }, (_, i) => ({
      t: new Date(at(h).getTime() + (i - 10) * 500).toISOString(), lat: 37.77 + dLat + (i - 10) * 0.01, lon: -122.42 + dLon + (i - 10) * 0.012,
    }));
    return {
      ok: true,
      data: {
        site: { id: 'site-1', name: 'Backyard', latitude: 37.77, longitude: -122.42, timezone: 'America/Los_Angeles' },
        tle: { epoch: at(-7).toISOString(), ageHours: 7, stale: false, source: 'iss' },
        radiusKm: 50,
        transits: [
          { body: 'moon', time: new Date(Math.floor(at(5).getTime() / 1000) * 1000 + 300).toISOString(), durationSec: 1.78,
            nearest: { lat: 37.78, lon: -122.41, distanceKm: 1.4, bearingDeg: 40 }, bandHalfWidthKm: 3.8, siteInBand: true,
            bodyAltitude: 26.6, bodyAzimuth: 245, issRangeKm: 837, centerline: line(5, 0, 0) },
          { body: 'sun', time: at(30).toISOString(), durationSec: 1.94,
            nearest: { lat: 37.85, lon: -122.52, distanceKm: 12.3, bearingDeg: 315 }, bandHalfWidthKm: 4.95, siteInBand: false,
            bodyAltitude: 19.1, bodyAzimuth: 199, issRangeKm: 1051, centerline: line(30, 0.08, -0.1) },
        ],
      },
    };
  }

  test('lists each transit with its time to the tenth, where to stand, a map, and the solar warning on the Sun', async ({ page }) => {
    await mockAllRoutes(page);
    let radiusAsked = '';
    await page.route('**/api/sky-events/iss-transits**', r => {
      radiusAsked = new URL(r.request().url()).searchParams.get('radiusKm') ?? '';
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(transits()) });
    });
    await page.goto('/forecast');
    await page.getByRole('tab', { name: 'Sky events' }).click();
    const section = page.locator('[data-iss-transits]');
    await expect(section.getByRole('heading', { name: 'ISS transits of the Moon and the Sun' })).toBeVisible();
    const moon = section.locator('[data-iss-transit="moon"]');
    await expect(moon).toContainText(/\d{1,2}:\d{2}:\d{2}\.3(?!\d)(?!.*[AP]M:)/);
    await expect(moon).toContainText('1.8 s, 27° high');
    // The mock reads wind in mph, so distances are in miles.
    await expect(moon).toContainText('You are inside the band, which is 4.7 mi wide.');
    await expect(moon.locator('[data-transit-map]')).toBeVisible();
    await expect(moon).not.toContainText('solar filter');
    const sun = section.locator('[data-iss-transit="sun"]');
    await expect(sun).toContainText('Travel at least 4.6 mi northwest');
    await expect(sun).toContainText('The center line is 7.6 mi away; the band is 6.2 mi wide.');
    await expect(sun).toContainText('certified solar filter');
    await sun.getByRole('button', { name: 'Show the center line on a map' }).click();
    const map = page.getByRole('dialog');
    await expect(map.getByRole('link', { name: 'Open the nearest point in OpenStreetMap' })).toHaveAttribute('href', /mlat=37\.85&mlon=-122\.52/);
    await map.getByRole('button', { name: 'Close' }).click();
    await expect(section).toContainText('From orbit data 7 h old.');
    expect(radiusAsked).toBe('50');
    await section.getByRole('combobox').selectOption({ label: '60 mi' });
    await expect.poll(() => radiusAsked).toBe('97');
  });
});


test.describe('Your sky over the nights (jjmartres/nebulis#103)', () => {
  const night = (date: string, mag: number, moonless = true) => ({
    night: date, value: 0.016 * 10 ** (0.4 * mag), frames: 100, moonlessFrames: moonless ? 90 : 0, moonless,
    moonUp: moonless ? 0 : 1, moonIllumination: moonless ? 0.05 : 0.99, targetAltitude: 62, magnitudesBrighter: mag,
  });
  const trend = {
    frames: 400,
    nights: 4,
    setups: [{
      key: 'h', camera: 'ZWO ASI585MC Air', focal: 605, filter: 'H', gain: null, binning: 2, unit: 'e/s/arcsec2',
      nights: [night('2026-09-05', 0), night('2026-09-14', 0.07), night('2026-09-26', 2.32, false), night('2026-10-12', 0.1)],
      darkest: { night: '2026-09-05', value: 0.016 }, trend: null,
    }],
  };

  test.beforeEach(async ({ page }) => {
    await mockAllRoutes(page);
    await page.route('**/library/sky-background**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(trend)) }));
    await page.goto('/forecast');
    await page.getByRole('tab', { name: 'My site' }).click();
  });

  test('draws one dot per night and sums the sky up', async ({ page }) => {
    const card = page.getByRole('region', { name: 'Your sky over the nights' });
    await expect(card).toBeVisible();
    await expect(card.getByRole('img')).toHaveCount(4);
    await expect(card.getByText('Your moonless nights are steady: 0.1 mag between the best and the worst. The full Moon makes your sky about 8× as bright.')).toBeVisible();
    await expect(card.getByText(/3 moonless nights so far, over 37 days/)).toBeVisible();
  });

  test('gives a night\'s sky on focus', async ({ page }) => {
    const card = page.getByRole('region', { name: 'Your sky over the nights' });
    await card.getByRole('img', { name: /September 26, 2026/ }).focus();
    await expect(card.getByText('8.5× brighter')).toBeVisible();
    await expect(card.getByText('Moon 99% lit')).toBeVisible();
  });
});

test.describe('Forecast Page: tabs', () => {
  test('opens on Tonight, one question at a time', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/forecast');
    await expect(page.getByRole('tab', { name: 'Tonight' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('group', { name: /hourly sky conditions/i })).toBeVisible();
    await expect(page.getByRole('region', { name: /ten years of clear nights/i })).toHaveCount(0);
    await expect(page.getByText(/85\+ ideal/i)).toBeHidden();
  });

  test('moves with the arrow keys and remembers the last tab', async ({ page }) => {
    await mockAllRoutes(page);
    await page.goto('/forecast');
    await page.getByRole('tab', { name: 'Tonight' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Nights ahead' })).toBeFocused();
    await expect(page.getByRole('tab', { name: 'Nights ahead' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: 'Sky events' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name: 'Sky events' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('tab', { name: 'Sky events' })).toHaveAttribute('aria-selected', 'true');
  });
});
