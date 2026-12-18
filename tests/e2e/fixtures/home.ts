/** API mocks for the Home board, shared by its spec files. */
import type { Page } from '@playwright/test';
import { mockAllRoutes, MOCK, json, ok } from './mocks';

export function laDateKey(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function isoAt(hoursFromNow: number): string {
  return new Date(Date.now() + hoursFromNow * 3_600_000).toISOString();
}

export const targets = [
  { ...MOCK.plannerTargets[0], id: 'M42', libraryObjectId: 'M42', isInWishlist: true, tonightRank: 0.91, maxAlt: 68, maxAltTime: isoAt(3) },
  { ...MOCK.plannerTargets[1], id: 'M45', libraryObjectId: null, isInWishlist: true, tonightRank: 0.86, maxAlt: 74, maxAltTime: isoAt(5) },
  { ...MOCK.plannerTargets[2], id: 'M31', libraryObjectId: 'M31', isInWishlist: true, tonightRank: 0.82, maxAlt: 58, maxAltTime: isoAt(2) },
  { ...MOCK.plannerTargets[0], id: 'M13', name: 'Hercules Cluster', ngcName: 'NGC 6205', type: 'Globular Cluster', constellation: 'Hercules', libraryObjectId: null, isInWishlist: true, tonightRank: 0.78, maxAlt: 61, maxAltTime: isoAt(4) },
];

export const objects = MOCK.objects.map((o, i) => ({
  ...o,
  lastSessionDate: i < 2 ? laDateKey(-1) : laDateKey(-3),
  processingStatus: i < 2 ? 'unprocessed' : 'processed',
  galleryImageVersion: 'test',
}));

export const images = MOCK.libraryImages.map((img, i) => ({
  ...img,
  date: laDateKey(i === 0 ? -1 : -i - 1),
  isProcessed: true,
  recordId: `rec-${i}`,
}));

export const catalogs = {
  messier: { catalog: 'messier', label: 'Messier', total: 110, imagedCount: 79, imagedInFrameCount: 2, byType: {}, objects: [{ number: 1, id: 'M1', ngcName: 'NGC 1952', name: 'Crab Nebula', type: 'Supernova Remnant', typeClass: 'other', constellation: 'Taurus', magnitude: 8.4, majorAxisArcmin: 6, ra: 83, dec: 22, isImaged: false, libraryObjectId: null, sessionCount: 0, imagedVia: null }] },
  caldwell: { catalog: 'caldwell', label: 'Caldwell', total: 109, imagedCount: 42, imagedInFrameCount: 0, byType: {}, objects: [{ number: 31, id: 'C31', ngcName: 'IC 405', name: 'Flaming Star Nebula', type: 'Emission Nebula', typeClass: 'nebula', constellation: 'Auriga', magnitude: 6, majorAxisArcmin: 30, ra: 79, dec: 34, isImaged: false, libraryObjectId: null, sessionCount: 0, imagedVia: null }] },
  herschel400: { catalog: 'herschel400', label: 'Herschel 400', total: 400, imagedCount: 63, imagedInFrameCount: 0, byType: {}, objects: [{ number: null, id: 'NGC891', ngcName: 'NGC 891', name: 'Silver Sliver Galaxy', type: 'Galaxy', typeClass: 'galaxy', constellation: 'Andromeda', magnitude: 10.8, majorAxisArcmin: 13, ra: 35, dec: 42, isImaged: false, libraryObjectId: null, sessionCount: 0, imagedVia: null }] },
};

export const events = {
  validFrom: laDateKey(0),
  validUntil: laDateKey(180),
  site: { id: 'site-1', name: 'Backyard', latitude: 37.77, longitude: -122.42, timezone: 'America/Los_Angeles' },
  from: laDateKey(0),
  to: laDateKey(30),
  events: [
    { id: 'e1', kind: 'meteorShower', title: 'Geminids peak', peak: isoAt(30), bodies: [], details: {}, local: { verdict: 'good', reason: 'Up to 120 meteors per hour after moonset.', bestTime: isoAt(30), altitudeDeg: 62, moonIllumination: 18, moonInterference: 'none', night: laDateKey(1) }, tips: [], gearNeeds: [] },
    { id: 'e2', kind: 'conjunction', title: 'Jupiter–Moon conjunction', peak: isoAt(72), bodies: [], details: {}, local: { verdict: 'marginal', reason: '3.2° apart, low in the east.', bestTime: isoAt(72), altitudeDeg: 21, moonIllumination: 30, moonInterference: 'some', night: laDateKey(3) }, tips: [], gearNeeds: [] },
  ],
};

const iss = {
  site: { id: 'site-1', name: 'Backyard', latitude: 37.77, longitude: -122.42, timezone: 'America/Los_Angeles' },
  tle: { epoch: isoAt(-4), ageHours: 4, stale: false, source: 'iss' },
  minAltitude: 10,
  passes: [{ rise: { t: isoAt(4), az: 300, alt: 0 }, peak: { t: isoAt(4.1), az: 330, alt: 61 }, set: { t: isoAt(4.2), az: 120, alt: 0 }, visible: { start: { t: isoAt(4), az: 300, alt: 10 }, end: { t: isoAt(4.2), az: 120, alt: 10 }, peak: { t: isoAt(4.1), az: 330, alt: 61 } }, magnitude: 1.2, endsInShadow: false, startsInShadow: false }],
};

const wishlist = targets.map((t, i) => ({ id: `w-${i}`, objectId: t.id, name: t.name, type: t.type, constellation: t.constellation, magnitude: t.magnitude, majorAxisArcmin: t.majorAxisArcmin, priority: 'medium', notes: '', addedAt: isoAt(-24) }));

export const plan = [{ id: 1, objectId: 'M42', objectName: 'Orion Nebula', ra: 5.58, dec: -5.39, startTime: isoAt(2), endTime: isoAt(3.5), notes: '', framingSetup: null, filterBand: null, filter: null, skipped: 0, outcome: null, createdAt: isoAt(-24), updatedAt: isoAt(-24) }];

export async function mockHome(page: Page) {
  await mockAllRoutes(page);
  await page.route('**/api/library/objects', r => r.fulfill(json(ok(objects))));
  await page.route('**/api/library/all-images**', r => r.fulfill(json(ok({ items: images, total: images.length, nextOffset: null }))));
  await page.route('**/api/wishlist', r => r.fulfill(json(ok(wishlist))));
  await page.route('**/api/catalog/geocode/reverse**', r => r.fulfill(json(ok({ city: 'San Francisco, CA', timezone: 'America/Los_Angeles' }))));
  await page.route('**/api/library/integration/progress', r => r.fulfill(json(ok([{ objectId: 'M42', filters: [{ filter: 'Ha', goalSec: 36000, exposureSec: 7200, remainingSec: 14400 }], complete: false }]))));
  await page.route('**/api/planner/tonight**', r => r.fulfill(json(ok({
    locationSet: true,
    targets,
    totalVisible: targets.length,
    nightStart: isoAt(-1),
    nightEnd: isoAt(8),
    sunset: isoAt(-2),
    sunrise: isoAt(9),
    timelineStart: isoAt(-2),
    timelineEnd: isoAt(9),
    moonIllumination: 42,
    moonPhase: 'Waxing Crescent',
    observerLat: 37.77,
    observerLon: -122.42,
    observerTimezone: 'America/Los_Angeles',
    siteId: 'site-1',
    siteName: 'Backyard',
  }))));
  await page.route(/\/api\/catalogs\/(messier|caldwell|herschel400)\/progress/, r => {
    const id = r.request().url().match(/catalogs\/([^/]+)\/progress/)?.[1] ?? 'messier';
    r.fulfill(json(ok(catalogs[id as keyof typeof catalogs] ?? catalogs.messier)));
  });
  await page.route(/\/api\/sky-events\?/, r => r.fulfill(json(ok(events))));
  await page.route('**/api/sky-events/iss-passes**', r => r.fulfill(json(ok(iss))));
  await page.route('**/api/storage/db-backups', r => r.fulfill(json(ok({ backups: [{ name: 'auto-1', path: '/data/backups/auto-1.sqlite', kind: 'upgrade', version: '2.3.2', createdAt: Date.now() - 86_400_000, sizeBytes: 1024 }], lastAttempt: null, dir: '/data/backups', maxRetainedPerKind: 5, currentVersion: '2.3.2' }))));
  await page.route('**/api/planned-sessions**', r => r.request().method() === 'GET' ? r.fulfill(json(ok(plan))) : r.fulfill(json(ok({ id: 1 }))));
  await page.route('**/api/telescopes/status/all', r => r.fulfill(json(ok([{ ...MOCK.allTelescopeStatusList[0], online: true, checkedAt: isoAt(-0.1) }]))));
  await page.route('**/api/storage/renest/status', r => r.fulfill(json(ok({ renest: { running: false }, flatObjects: 0 }))));
  await page.route('**/thumbnail**', r =>
    r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('') }));
}

