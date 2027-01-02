// @vitest-environment jsdom
/** Planning at 3 AM: everything counts from the clock, not from dusk. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { TonightPanel } from '../../src/components/objectDetail/TonightPanel';
import { placeBlock } from '../../src/components/planner/planSlot';
import { scoreNight } from '../../src/lib/plannerNight';
import { nightLeftFrom, stillUpFirst } from '../../src/lib/tonightLeft';
import type { ForecastHour } from '../../src/lib/api/planner';
import type { TFunc } from '../../src/lib/forecastScore';
import type { ObservingSite } from '../../src/lib/api/sites';
import { runAs24HourBrowser } from './helpers/clock';

runAs24HourBrowser();

const START = Date.parse('2026-01-15T02:00:00Z');
const END = Date.parse('2026-01-15T12:00:00Z');
const at = (h: number) => START + h * 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

describe('the part of the night that is left', () => {
  it('starts at the clock once it is dark, on the next five minutes', () => {
    expect(nightLeftFrom(START, END, at(8) + 61_000)).toBe(at(8) + 5 * 60_000);
  });
  it('is the whole night before dark, after dawn and for another night', () => {
    expect(nightLeftFrom(START, END, at(-2))).toBe(START);
    expect(nightLeftFrom(START, END, at(11))).toBe(START);
  });
});

describe('the order of the targets', () => {
  const dark = { start: START, end: END };
  const targets = [{ id: 'set', setsAt: iso(at(3)) }, { id: 'late', setsAt: iso(END) }, { id: 'going', setsAt: iso(at(8.5)) }, { id: 'never', setsAt: null }];
  it('puts what is still up first and keeps the ranking inside each part', () => {
    expect(stillUpFirst(targets, at(8), dark).map(t => t.id)).toEqual(['late', 'never', 'set', 'going']);
  });
  it('leaves the ranking alone before dark', () => {
    expect(stillUpFirst(targets, at(-1), dark)).toBe(targets);
  });
});

describe('the best window', () => {
  const t: TFunc = (key, o) => (o && 'start' in o ? `${key} ${String(o.start)} ${String(o.end)}` : key);
  // Clear for hours 0 to 4, cloud, then clear again from 7 to 9.
  const cloud = [0, 0, 0, 0, 0, 100, 100, 0, 0, 0, 100];
  const hours: ForecastHour[] = cloud.map((cloudCover, i) => ({
    time: iso(at(i)), cloudCover, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0, seeing: 2, transparency: null,
    humidity: 40, temperature: 10, dewPoint: -5, wind: 5, visibility: null, precipProb: 0, jetStream: 20, cape: 0,
  }));
  const night = (now?: number, rows = hours) => scoreNight(rows, 5, 'UTC', { start: START, end: END }, t, now)!;

  it('is the longest one, and stays while it is under way', () => {
    expect(night(at(1)).bestWindow!.end.getTime()).toBe(at(4.5));
    expect(night(at(1)).passedWindow).toBeNull();
  });
  it('is the next one once the best has passed, which is said', () => {
    const late = night(at(6));
    expect(late.passedWindow!.end.getTime()).toBe(at(4.5));
    expect(late.bestWindow!.start.getTime()).toBe(at(6.5));
    expect(late.bestWindow!.end.getTime()).toBe(at(9.5));
    expect(late.advice).toContain('scoreRecommendation.partOfNight 08:30');
  });
  it('is none when nothing clear is left, and the advice no longer names the hours that are over', () => {
    const late = night(at(6), hours.map((h, i) => (i >= 5 ? { ...h, cloudCover: 100 } : h)));
    expect(late.bestWindow).toBeNull();
    expect(late.passedWindow).not.toBeNull();
    expect(late.advice).toContain('scoreRecommendation.windowPassed');
  });
  it('does not change the score of the night', () => {
    expect(night(at(6)).score).toBe(night().score);
  });
  it('shows a single usable hour as the best hour', () => {
    const one = hours.map((h, i) => (i === 2 ? h : { ...h, cloudCover: 100 }));
    const n = scoreNight(one, 5, 'UTC', { start: START, end: END }, t)!;
    expect(n.bestWindow).toBeNull();
    expect(n.bestHour!.start.getTime()).toBe(at(1.5));
    expect(n.bestHour!.end.getTime()).toBe(at(2.5));
    expect(n.bestHour!.score).toBeGreaterThanOrEqual(55);
    expect(n.leastBadHour).toBeNull();
  });
  it('offers and advises nothing once the clear part has ended, even a single hour', () => {
    for (const clear of [[2], [2, 3]]) {
      const n = night(at(6), hours.map((h, i) => (clear.includes(i) ? h : { ...h, cloudCover: 100 })));
      expect(n.verdict!.kind).toBe('clearOver');
      expect(n.passedWindow).not.toBeNull();
      expect([n.bestWindow, n.bestHour, n.leastBadHour, n.tip]).toEqual([null, null, null, '']);
    }
  });
  it('gives the least-bad hour only when nothing is usable', () => {
    const poor = hours.map(h => ({ ...h, cloudCover: 100 }));
    const n = scoreNight(poor, 5, 'UTC', { start: START, end: END }, t)!;
    expect(n.bestWindow).toBeNull();
    expect(n.bestHour).toBeNull();
    expect(n.leastBadHour!.score).toBeLessThan(55);
  });
});

describe('placing a target from the list', () => {
  const m42 = { ra: 5.59, dec: -5.39, lat: 40, lon: -105, nightStart: iso(START), nightEnd: iso(END), busy: [] as { start: number; end: number }[] };
  const m44 = { ...m42, ra: 8.67, dec: 19.67 };
  it('never lands on a target already there', () => {
    const now = at(8);
    const placed = placeBlock({ ...m44, nowMs: now, busy: [{ start: at(8), end: at(9) }] });
    expect(placed.ok && placed.start.getTime()).toBeGreaterThanOrEqual(at(9));
  });
  it('takes a shorter block when the free time is shorter than the usual one', () => {
    const placed = placeBlock({ ...m44, nowMs: at(8), busy: [{ start: at(8.75), end: END }] });
    expect(placed.ok && (placed.end.getTime() - placed.start.getTime()) / 60_000).toBeLessThanOrEqual(45);
  });
  it('says the night is full instead of overlapping', () => {
    expect(placeBlock({ ...m44, nowMs: at(8), busy: [{ start: at(7), end: END }] })).toEqual({ ok: false, reason: 'full' });
  });
  it('says a target has set instead of planning it under the ground', () => {
    expect(placeBlock({ ...m42, nowMs: at(9) })).toEqual({ ok: false, reason: 'down' });
  });
});

describe('the object page late at night', () => {
  beforeAll(async () => { await i18n.changeLanguage('en'); await i18n.loadNamespaces(['library']); });
  afterEach(() => { vi.useRealTimers(); });
  const site: ObservingSite = {
    id: 's', name: 'Backyard', latitude: 40, longitude: -105, timezone: 'America/Denver', minAlt: 20, horizonProfile: [], visibleSkyMap: [], bortleClass: 4,
    isDefault: true, sortOrder: 0, createdAt: '2026-01-01T00:00:00Z',
  };
  const words = (now: number) => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
    client.setQueryData(['sites'], [site]);
    return renderToStaticMarkup(
      <ThemeProvider><QueryClientProvider client={client}><MemoryRouter>
        <TonightPanel raHours={5.59} decDegrees={-5.39} site={site} variant="hero" />
      </MemoryRouter></QueryClientProvider></ThemeProvider>,
    ).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  };
  it('says how long it is still up once the peak is over', () => {
    const text = words(at(5)); // midnight in Denver, M42 past its peak
    expect(text).not.toContain('Climbs to');
    expect(text).toMatch(/Highest at \d{2}:\d{2}\. Still above 20° until \d{2}:\d{2}\./);
  });
  it('says it is over for tonight once it is too low', () => {
    const text = words(at(9.5));
    expect(text).not.toContain('Climbs to');
    expect(text).toMatch(/Too low for the rest of tonight/);
  });
  it('still names the peak that is ahead', () => {
    expect(words(at(-3))).toContain('Climbs to');
  });
});
