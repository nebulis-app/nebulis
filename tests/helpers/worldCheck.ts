/**
 * The forecast, the Planner list, Plan My Night and sky events, asked for through the real routes at places around
 * the world, and the rules every answer must obey. Shared by tests/backend/worldwide.test.ts (generated weather) and
 * scripts/world-report.ts (live weather), so the two can never disagree on what counts as wrong.
 *
 * Imports no server module at the top: the caller sets DATA_DIR first.
 */
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

export interface WorldSite { name: string; lat: number; lon: number }

export const WORLD_SITES: readonly WorldSite[] = [
  { name: 'Phoenix', lat: 33.45, lon: -112.07 },
  { name: 'Quito', lat: -0.18, lon: -78.47 },
  { name: 'Singapore', lat: 1.35, lon: 103.82 },
  { name: 'Sydney', lat: -33.87, lon: 151.21 },
  { name: 'Punta Arenas', lat: -53.16, lon: -70.91 },
  { name: 'London', lat: 51.51, lon: -0.13 },
  { name: 'Reykjavik', lat: 64.15, lon: -21.94 },
  { name: 'Tromsø', lat: 69.65, lon: 18.96 },
  { name: 'Auckland', lat: -36.85, lon: 174.76 },
  { name: 'Kolkata', lat: 22.57, lon: 88.36 },
];

export async function startWorldApp(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const { apiEnvelope } = await import('../../server/middleware/apiEnvelope');
  const { forecastRouter } = await import('../../server/routes/forecast');
  const { plannerRouter } = await import('../../server/routes/planner');
  const { skyEventsRouter } = await import('../../server/routes/skyEvents');
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 'world'; req.userId = 'world'; req.userRole = 'admin'; next(); });
  app.use('/forecast', forecastRouter);
  app.use('/planner', plannerRouter);
  app.use('/sky-events', skyEventsRouter);
  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

export interface Hour { time: string; cloudCover: number }
export interface Forecast {
  timezone: string;
  hourly: Hour[];
  tonight: {
    date: string; sunUp?: boolean; sunset: string; sunrise: string; darkHours: number;
    nauticalTwilightEnd: string; nauticalTwilightStart: string;
    astronomicalTwilightEnd: string; astronomicalTwilightStart: string;
  };
  nightRatings: { date: string; score: number }[];
  sources: { weather: string | null };
}
export interface Target {
  id: string; name: string; type: string; ra: number; dec: number; magnitude: number | null;
  majorAxisArcmin: number | null; constellation: string | null; commonNames: string[]; isAlreadyImaged: boolean;
  maxAlt: number; maxAltTime: string | null; risesAt: string | null; setsAt: string | null;
  tonightRank: number;
}
export interface Tonight {
  targets: Target[];
  nightStart: string | null; nightEnd: string | null; sunset: string | null; sunrise: string | null;
  moonIllumination: number; observerTimezone: string;
}
export interface Block {
  target: { id: string; name: string }; start: string; end: string; meanAlt: number; moonVerdict: string;
  /** Closest the Moon comes while it is up; null when it stays down. */
  moonSeparation: number | null;
}
export interface Plan { blocks: Block[]; skippedSlots: { start: string }[]; notWorthIt: boolean; stepsAside: unknown[] }
export interface SkyEventRow {
  id: string; kind: string; title: string; peak: string;
  positions: { body: string; ra: number; dec: number }[];
  local: { verdict: string; reason: string; bestTime?: string; altitudeDeg?: number; night: string };
}

async function get<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const body = await res.json() as { ok: boolean; data: T; error?: unknown };
  if (!res.ok || !body.ok) throw new Error(`${res.status} from ${url}: ${JSON.stringify(body.error)}`);
  return body.data;
}

export const askForecast = (base: string, s: WorldSite) => get<Forecast>(`${base}/forecast?lat=${s.lat}&lon=${s.lon}`);
export const askTonight = (base: string, s: WorldSite) => get<Tonight>(`${base}/planner/tonight?lat=${s.lat}&lon=${s.lon}`);
export const askEvents = async (base: string, s: WorldSite, from: string, to: string) =>
  (await get<{ events: SkyEventRow[] }>(`${base}/sky-events?lat=${s.lat}&lon=${s.lon}&from=${from}&to=${to}`)).events;

/** The minimum altitude the Planner applies when no observing site is set. */
export const MIN_ALT = 20;
const MAX_BLOCKS = 6;

/** Plan My Night over the list the Planner just gave, as the web sends it. */
export async function askPlan(base: string, s: WorldSite, tonight: Tonight, useForecast: boolean): Promise<Plan> {
  const res = await fetch(`${base}/planner/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targets: tonight.targets, observerLat: s.lat, observerLon: s.lon,
      windowStart: tonight.nightStart, windowEnd: tonight.nightEnd,
      maxObjects: MAX_BLOCKS, minAlt: MIN_ALT, moonIllumination: tonight.moonIllumination,
      visibleSkyMap: null, useForecast,
    }),
  });
  const body = await res.json() as {
    ok: boolean; data: Block[]; error?: unknown;
    meta: { weather: { skippedSlots: { start: string }[] }; notWorthIt?: boolean; stepsAside?: unknown[] };
  };
  if (!res.ok || !body.ok) throw new Error(`${res.status} from /planner/plan at ${s.name}: ${JSON.stringify(body.error)}`);
  return {
    blocks: body.data, skippedSlots: body.meta.weather.skippedSlots,
    notWorthIt: body.meta.notWorthIt === true, stepsAside: body.meta.stepsAside ?? [],
  };
}

const ms = (iso: string) => Date.parse(iso);
const HOUR = 3_600_000;

// ─── Rules. Each returns what is wrong, in words; an empty list is a pass. ───

export function checkForecast(f: Forecast): string[] {
  const bad: string[] = [];
  const t = f.tonight;
  if (f.sources.weather === null || f.hourly.length < 48) bad.push(`only ${f.hourly.length} forecast hours`);
  for (let i = 1; i < f.hourly.length; i++) {
    if (!(ms(f.hourly[i].time) > ms(f.hourly[i - 1].time))) { bad.push(`hours out of order at ${f.hourly[i].time}`); break; }
  }
  if (f.hourly.some(h => !(h.cloudCover >= 0 && h.cloudCover <= 100))) bad.push('cloud cover outside 0 to 100');

  // Whichever of these the night has must come in this order.
  const order = [t.sunset, t.nauticalTwilightEnd, t.astronomicalTwilightEnd,
    t.astronomicalTwilightStart, t.nauticalTwilightStart, t.sunrise].filter(Boolean);
  for (let i = 1; i < order.length; i++) {
    if (!(ms(order[i]) > ms(order[i - 1]))) { bad.push(`twilight times out of order: ${order.join(' < ')}`); break; }
  }
  if (!(t.darkHours >= 0 && t.darkHours <= 24)) bad.push(`dark hours ${t.darkHours}`);

  for (const r of f.nightRatings) {
    if (!(r.score >= 0 && r.score <= 100)) bad.push(`score ${r.score} on ${r.date}`);
    if (r.date < t.date) bad.push(`rating for a past night ${r.date}`);
  }
  // A night the Sun sets on, with nautical dark or better, must be rated.
  if (t.nauticalTwilightEnd && !f.nightRatings.some(r => r.date === t.date)) bad.push(`tonight ${t.date} has dark but no score`);
  return bad;
}

export function checkTonight(s: WorldSite, n: Tonight): string[] {
  const bad: string[] = [];
  if (!n.nightStart || !n.nightEnd) {
    if (n.targets.length > 0) bad.push(`${n.targets.length} targets listed on a night with no dark window`);
    return bad;
  }
  const start = ms(n.nightStart), end = ms(n.nightEnd);
  if (!(end > start && end - start <= 24 * HOUR)) bad.push(`dark window ${n.nightStart} to ${n.nightEnd}`);
  if (end - start < HOUR) return bad;
  if (n.targets.length < 20) bad.push(`only ${n.targets.length} targets`);

  const impossible = n.targets.filter(t => t.maxAlt > 90 - Math.abs(s.lat - t.dec) + 0.5);
  if (impossible.length) bad.push(`higher than possible from here: ${impossible.slice(0, 3).map(t => t.id).join(', ')}`);
  const low = n.targets.filter(t => t.maxAlt < MIN_ALT);
  if (low.length) bad.push(`below ${MIN_ALT} degrees: ${low.slice(0, 3).map(t => t.id).join(', ')}`);
  const outside = n.targets.filter(t => [t.risesAt, t.maxAltTime, t.setsAt].some(x => x !== null && (ms(x) < start || ms(x) > end)));
  if (outside.length) bad.push(`times outside the night: ${outside.slice(0, 3).map(t => t.id).join(', ')}`);
  if (new Set(n.targets.map(t => t.id)).size !== n.targets.length) bad.push('a target is listed twice');

  // A hemisphere must show its own sky.
  if (s.lat < -20 && !n.targets.some(t => t.dec < -50)) bad.push('no far southern objects at a southern site');
  if (s.lat > 40 && !n.targets.some(t => t.dec > 50)) bad.push('no far northern objects at a northern site');
  return bad;
}

export async function checkPlan(n: Tonight, p: Plan): Promise<string[]> {
  const { minMoonDistance } = await import('../../server/lib/best/goodHours');
  const bad: string[] = [];
  if (!n.nightStart || !n.nightEnd) return bad;
  const start = ms(n.nightStart), end = ms(n.nightEnd);
  const listed = new Set(n.targets.map(t => t.id));
  // A window this long must hold something, unless the planner says why not.
  if (end - start >= 3 * HOUR && p.blocks.length === 0 && p.skippedSlots.length === 0 && !p.notWorthIt && p.stepsAside.length === 0) {
    bad.push('an empty plan with no reason given');
  }
  let last = start;
  for (const b of [...p.blocks].sort((a, c) => ms(a.start) - ms(c.start))) {
    const label = `${b.target.id} ${b.start}`;
    if (ms(b.start) < start - 60_000 || ms(b.end) > end + 60_000) bad.push(`block outside the night: ${label}`);
    if (!(ms(b.end) > ms(b.start))) bad.push(`block with no length: ${label}`);
    if (ms(b.start) < last - 60_000) bad.push(`block overlaps the one before: ${label}`);
    if (b.meanAlt < MIN_ALT - 0.1) bad.push(`block at ${b.meanAlt} degrees: ${label}`);
    // The planner's own limit (server/lib/best). 2 degrees of slack: it samples the Moon more coarsely than the label does.
    if (b.moonSeparation !== null && b.moonSeparation < minMoonDistance(n.moonIllumination) - 2) {
      bad.push(`block ${b.moonSeparation} degrees from the Moon: ${label}`);
    }
    if (!listed.has(b.target.id)) bad.push(`block for a target that was not listed: ${label}`);
    last = ms(b.end);
  }
  if (new Set(p.blocks.map(b => b.target.id)).size !== p.blocks.length) bad.push('a target is planned twice');
  return bad;
}

/** Blocks the planner scheduled and then labelled with the red Moon warning the timeline draws. */
export function moonWarnings(p: Plan): string[] {
  return p.blocks.filter(b => b.moonVerdict === 'warning').map(b => `${b.target.id} at ${b.moonSeparation} degrees`);
}

export async function checkEvents(s: WorldSite, timeZone: string, events: SkyEventRow[]): Promise<string[]> {
  const { nightKeyOf } = await import('../../server/lib/skyEvents');
  const { altAz } = await import('../../server/lib/astroCalc');
  const bad: string[] = [];
  for (const e of events) {
    const { verdict, reason, bestTime, altitudeDeg, night } = e.local;
    const label = `${e.title} (${night})`;
    if (!['good', 'marginal', 'poor', 'unknown'].includes(verdict)) bad.push(`verdict ${verdict}: ${label}`);
    if (!reason || /NaN|undefined|null|Invalid/.test(reason)) bad.push(`reason "${reason}": ${label}`);
    if (altitudeDeg !== undefined && !(altitudeDeg >= -90 && altitudeDeg <= 90)) bad.push(`altitude ${altitudeDeg}: ${label}`);
    if (verdict !== 'good' && verdict !== 'marginal') continue;
    if (altitudeDeg !== undefined && altitudeDeg <= 0) bad.push(`rated ${verdict} below the horizon: ${label}`);
    if (!bestTime) continue;
    // The eclipse is timed by the eclipse itself, which can fall after the local noon that ends the night.
    if (!e.kind.endsWith('Eclipse') && nightKeyOf(new Date(bestTime), timeZone) !== night) {
      bad.push(`best time ${bestTime} is not in the night it is listed under: ${label}`);
    }
    // Fixed bodies can be checked against the geometry; the Moon moves too far.
    const fixed = e.positions.filter(p => p.body !== 'Moon');
    if (fixed.some(p => altAz(p.ra, p.dec, s.lat, s.lon, new Date(bestTime)).alt < 0)) {
      bad.push(`rated ${verdict} but below the horizon at ${bestTime}: ${label}`);
    }
  }
  return bad;
}
