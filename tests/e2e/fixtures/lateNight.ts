import type { Page } from '@playwright/test';
import { MOCK, json, mockAllRoutes, ok } from './mocks';

/**
 * A real January night in San Francisco with the browser's clock set inside it, so the sky the page works out for itself
 * agrees with the targets the server sends. Clear from 7 to 11 PM, cloud until 3 AM, then clear again until dawn.
 */
const LAT = 37.77;
const LON = -122.42;
const HOUR = 3_600_000;
const SUNSET = Date.parse('2027-01-15T01:15:00Z');
const DUSK = Date.parse('2027-01-15T02:50:00Z');
const DAWN = Date.parse('2027-01-15T13:50:00Z');
const SUNRISE = Date.parse('2027-01-15T15:24:00Z');
export const EARLY_EVENING = '2027-01-15T01:40:00Z';
export const THREE_AM = '2027-01-15T11:02:00Z';
const iso = (ms: number) => new Date(ms).toISOString();

function altitude(ra: number, dec: number, ms: number): number {
  const days = ms / 86_400_000 + 2440587.5 - 2451545;
  const hourAngle = (280.46061837 + 360.98564736629 * days + LON - ra * 15) * Math.PI / 180;
  const d = dec * Math.PI / 180;
  const l = LAT * Math.PI / 180;
  return Math.asin(Math.sin(l) * Math.sin(d) + Math.cos(l) * Math.cos(d) * Math.cos(hourAngle)) * 180 / Math.PI;
}

function target(id: string, name: string, type: string, constellation: string, magnitude: number, size: number, ra: number, dec: number, tonightRank: number, now: number) {
  const steps = Array.from({ length: Math.round((DAWN - DUSK) / 300_000) + 1 }, (_, i) => DUSK + i * 300_000);
  const up = steps.filter(ms => altitude(ra, dec, ms) >= 20);
  const peak = steps.reduce((best, ms) => (altitude(ra, dec, ms) > altitude(ra, dec, best) ? ms : best));
  return {
    ...MOCK.plannerTargets[2], id, ngcName: '', name, type, constellation, magnitude, majorAxisArcmin: size, ra, dec, commonNames: [name], messier: Number(id.slice(1)),
    altNow: altitude(ra, dec, now), maxAlt: altitude(ra, dec, peak), maxAltTime: iso(peak), risesAt: iso(up[0]), setsAt: iso(up[up.length - 1]),
    isInWishlist: false, isAlreadyImaged: false, libraryObjectId: null, tonightRank, bestTonightScore: tonightRank,
    altCurve: Array.from({ length: 29 }, (_, i) => { const ms = SUNSET + i * HOUR / 2; return { t: iso(ms), alt: altitude(ra, dec, ms) }; }),
  };
}

export async function mockLateNight(page: Page, at: string = THREE_AM) {
  const now = Date.parse(at);
  const targets = [
    target('M31', 'Andromeda Galaxy', 'Galaxy', 'Andromeda', 3.4, 178, 0.712, 41.27, 98, now),
    target('M45', 'Pleiades', 'Open Cluster', 'Taurus', 1.6, 110, 3.79, 24.12, 95, now),
    target('M42', 'Orion Nebula', 'Emission Nebula', 'Orion', 4, 85, 5.59, -5.39, 93, now),
    target('M81', 'Bode’s Galaxy', 'Galaxy', 'Ursa Major', 6.9, 27, 9.93, 69.07, 90, now),
    target('M66', 'Leo Triplet', 'Galaxy', 'Leo', 8.9, 9, 11.34, 12.99, 84, now),
    target('M51', 'Whirlpool Galaxy', 'Galaxy', 'Canes Venatici', 8.4, 11, 13.5, 47.2, 82, now),
    target('M101', 'Pinwheel Galaxy', 'Galaxy', 'Ursa Major', 7.9, 29, 14.05, 54.35, 78, now),
  ];
  const plan = [{
    id: 1, objectId: 'M81', objectName: 'Bode’s Galaxy', ra: 9.93, dec: 69.07, startTime: '2027-01-15T12:00:00Z', endTime: '2027-01-15T13:00:00Z', notes: '',
    framingSetup: null, filterBand: null, filter: null, skipped: 0, outcome: null, createdAt: iso(SUNSET), updatedAt: iso(SUNSET),
  }];
  const from = Date.parse('2027-01-14T08:00:00Z');
  const cloudAt = (ms: number) => (ms >= Date.parse('2027-01-15T03:00:00Z') && ms < Date.parse('2027-01-15T07:00:00Z') ? 4 : ms >= Date.parse('2027-01-15T11:00:00Z') && ms < Date.parse('2027-01-15T14:00:00Z') ? 8 : 88);
  const hourly = Array.from({ length: 96 }, (_, i) => ({ ...MOCK.forecast.hourly[0], time: iso(from + i * HOUR), cloudCover: cloudAt(from + i * HOUR), cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0, precipProb: 0, humidity: 50, wind: 6, jetStream: 25 }));
  await page.clock.setFixedTime(new Date(at));
  await mockAllRoutes(page);
  await page.route('**/api/planner/tonight**', r => r.fulfill(json(ok({
    locationSet: true, targets, totalVisible: targets.length, nightStart: iso(DUSK), nightEnd: iso(DAWN), sunset: iso(SUNSET), sunrise: iso(SUNRISE),
    timelineStart: iso(SUNSET), timelineEnd: iso(SUNRISE), moonIllumination: 45, moonPhase: 'First Quarter', observerLat: LAT, observerLon: LON,
    observerTimezone: 'America/Los_Angeles', siteId: 'site-1', siteName: 'Backyard',
  }))));
  await page.route('**/api/planned-sessions**', r => (r.request().method() === 'GET' ? r.fulfill(json(ok(plan))) : r.fulfill(json(ok({ id: 2 })))));
  await page.route(/\/api\/forecast(\?|$)/, r => r.fulfill(json(ok({
    ...MOCK.forecast, hourly,
    tonight: {
      ...MOCK.forecast.tonight, moonIllumination: 45, moonPhase: 'First Quarter', moonRise: '2027-01-14T19:20:00Z', moonSet: '2027-01-15T08:10:00Z', sunset: iso(SUNSET), sunrise: iso(SUNRISE),
      astronomicalTwilightEnd: iso(DUSK), astronomicalTwilightStart: iso(DAWN), nauticalTwilightEnd: iso(DUSK - HOUR / 2), nauticalTwilightStart: iso(DAWN + HOUR / 2), darkHours: 11, nauticalDarkHours: 12,
    },
    nightRatings: MOCK.forecast.nightRatings.map((night, i) => ({ ...night, date: `2027-01-${14 + i}` })),
  }))));
}
