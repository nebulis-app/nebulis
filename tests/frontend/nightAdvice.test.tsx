// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import i18n from '../../src/i18n';
import { ImagingWindow } from '../../src/components/forecast/ImagingWindow';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { scoreNight } from '../../src/lib/plannerNight';
import type { ForecastHour } from '../../src/lib/api/planner';
import type { TFunc } from '../../src/lib/forecastScore';

/** Flagstaff, 22 Dec 2026: clear until 10 PM, overcast from midnight, a bright Moon up since the afternoon. */
const TZ = 'America/Phoenix';
const FIRST = Date.parse('2026-12-23T01:00:00Z'); // 6 PM
const CLOUD = [0, 0, 0, 0, 30, 60, 100, 100, 100, 100, 100, 100, 100];
const hours = (cloud: number[], humidity = 40): ForecastHour[] => cloud.map((cloudCover, i) => ({
  time: new Date(FIRST + i * 3_600_000).toISOString(),
  cloudCover, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0,
  seeing: 2, transparency: null, humidity, temperature: 10, dewPoint: -5,
  wind: 5, visibility: null, precipProb: 0, jetStream: 20, cape: 0,
}));
const dark = { start: Date.parse('2026-12-23T01:50:00Z'), end: Date.parse('2026-12-23T13:00:00Z') };
const t: TFunc = (key, o) => (o && 'start' in o ? `${key} ${o.start} ${o.end}` : key);

describe('the advice for a night', () => {
  it('names the clear hours of a night that clouds over, instead of "stay inside"', () => {
    const night = scoreNight(hours(CLOUD), 95, TZ, dark, t)!;
    expect(night.score).toBeLessThan(55);
    expect(night.advice).toContain('scoreRecommendation.partOfNight');
    // Dark from 6:50 PM, inside the hour of the first clear row.
    expect(night.advice).toMatch(/6:50.*10:00/);
    expect(night.bestWindow!.start.getTime()).toBe(dark.start);
  });

  it('finds the same window whatever span of hours the page passes', () => {
    const extra = [-2, -1].map(i => ({ ...hours([0])[0], time: new Date(FIRST + i * 3_600_000).toISOString() }));
    const later = [13, 14].map(i => ({ ...hours([0])[0], time: new Date(FIRST + i * 3_600_000).toISOString() }));
    expect(scoreNight([...extra, ...hours(CLOUD), ...later], 95, TZ, dark, t)).toEqual(scoreNight(hours(CLOUD), 95, TZ, dark, t));
  });

  it('still says to stay inside when the whole night is overcast', () => {
    expect(scoreNight(hours(CLOUD.map(() => 100), 100), 95, TZ, dark, t)!.advice).toBe('scoreRecommendation.overcast');
  });

  it('speaks for the whole night when all of it is usable', () => {
    expect(scoreNight(hours(CLOUD.map(() => 0)), 10, TZ, dark, t)!.advice).toBe('scoreRecommendation.darkSkies');
  });

  it('ignores one bad hour in the middle', () => {
    const advice = scoreNight(hours(CLOUD.map((_, i) => (i === 7 ? 100 : 0))), 10, TZ, dark, t)!.advice;
    expect(advice).not.toBe('scoreRecommendation.overcast');
  });
});

describe('the Moon column', () => {
  let host: HTMLElement | null = null;
  beforeAll(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    await i18n.loadNamespaces(['forecast', 'common']);
  });
  afterEach(() => { host?.remove(); host = null; });

  it('has the Moon up in the hour darkness falls in, when it rose that afternoon', () => {
    host = document.body.appendChild(document.createElement('div'));
    const tonight = {
      moonIllumination: 95, moonRise: '2026-12-22T22:50:00Z', moonSet: '2026-12-23T13:30:00Z',
      astronomicalTwilightEnd: new Date(dark.start).toISOString(), astronomicalTwilightStart: new Date(dark.end).toISOString(),
      nauticalTwilightEnd: '2026-12-23T01:20:00Z', nauticalTwilightStart: '2026-12-23T13:30:00Z',
    };
    act(() => {
      createRoot(host!).render(
        <ThemeProvider>
          <ImagingWindow hours={hours(CLOUD)} tonight={tonight} timeZone={TZ} darkWindow={dark} tempUnit="celsius" windUnit="kmh" isDark />
        </ThemeProvider>,
      );
    });
    const rows = [...host.querySelectorAll('tbody tr')].map(r => r.textContent ?? '');
    expect(rows[0]).toContain('6:00');
    expect(rows.filter(r => /Down/.test(r))).toEqual([]);
  });
});
