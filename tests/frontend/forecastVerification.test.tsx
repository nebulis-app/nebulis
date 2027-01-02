// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { AuthProvider } from '../../src/contexts/AuthContext';
import { ThemeProvider } from '../../src/hooks/useTheme';
import type { ForecastVerification, VerificationModel } from '../../src/lib/api/planner';
import { nightVerdict } from '../../src/lib/forecastVerification';
import { ForecastReliability } from '../../src/components/forecast/ForecastReliability';
import { ForecastVsFrames } from '../../src/components/observationDetail/ForecastVsFrames';

/** The weather models scored on the user's frames: the card, and one night's facts. Rendered from a seeded cache. */
beforeAll(async () => { await i18n.changeLanguage('en'); });

const model = (id: string, hits: number, correctClear: number, over: Partial<VerificationModel> = {}): VerificationModel => ({
  model: id, hours: 80, nights: 12, hits, misses: 10 - hits, correctClear, falseAlarms: 70 - correctClear, accuracy: null,
  skill: (hits / 10 + correctClear / 70) / 2, sameAs: null, meanCloudWhenCloudy: null, meanCloudWhenClear: null, ...over,
});
const hour = (h: string, cloudy: boolean, forecasts: Record<string, number | null>) => ({ hour: h, frames: 10, cloudyFrames: cloudy ? 8 : 0, cloudy, forecasts });
const DATA: ForecastVerification = {
  maxCloudCover: 30, models: [model('best_match', 2, 45, { sameAs: 'icon_seamless' }), model('ecmwf_ifs025', 8, 60), model('icon_seamless', 2, 45)],
  best: 'ecmwf_ifs025', nights: 12, nightsBeforeArchive: 0, hours: 80, cloudyHours: 10, loading: null, fetchFailed: false, source: 'open-meteo-previous-runs',
  night: { night: '2026-09-05', hours: [
    hour('2026-09-05T21:00Z', true, { best_match: 60, icon_seamless: 60, ecmwf_ifs025: 70 }),
    hour('2026-09-05T22:00Z', false, { best_match: 40, icon_seamless: 40, ecmwf_ifs025: 10 }),
    hour('2026-09-05T23:00Z', false, { best_match: 50, icon_seamless: 50, ecmwf_ifs025: null }),
  ] },
};
/** The text on screen, with the parts of the page a screen reader gets left in. */
function show(key: unknown[], data: ForecastVerification, ui: ReactNode): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(key, data);
  return renderToStaticMarkup(<QueryClientProvider client={client}><AuthProvider><ThemeProvider>{ui}</ThemeProvider></AuthProvider></QueryClientProvider>);
}
const card = (over: Partial<ForecastVerification> = {}) => show(['forecast-verification', 's'], { ...DATA, ...over }, <ForecastReliability siteId="s" isDark />);
const rows = (html: string) => html.split('<tr>').length - 1;

describe('nightVerdict', () => {
  it('gives the forecast used here and the best model over the hours with frames', () => {
    expect(nightVerdict(DATA)).toEqual({ hours: 3, cloudyHours: 1, used: 50, best: { model: 'ecmwf_ifs025', cloud: 40 } });
  });

  it('names no second model when the one used here is also the best', () => {
    expect(nightVerdict({ ...DATA, best: 'icon_seamless' })?.best).toBeNull();
  });

  it('has nothing to say without frames, without data, or before the past forecast is in', () => {
    expect(nightVerdict({ ...DATA, night: null })).toBeNull();
    expect(nightVerdict(undefined)).toBeNull();
    expect(nightVerdict({ ...DATA, night: { night: 'x', hours: [hour('h', false, { icon_seamless: null })] } })).toBeNull();
  });
});

describe('ForecastReliability', () => {
  it('names the best model, says how the forecast used here does, and tags it', () => {
    const html = card();
    expect(html).toContain('ECMWF sees the clouds best here: it caught 8 of 10 cloudy hours and called 86% of the clear hours clear. The forecast this page uses (ICON) does no better than chance.');
    expect(html).toContain('ICON (used here)');
    // Best match is ICON here, so it is not listed a second time.
    expect(html).not.toContain('Best match');
    expect(rows(html)).toBe(3);
  });

  it('lists the forecast used here on its own where it is none of the other models', () => {
    const html = card({ models: [model('best_match', 7, 60), model('ecmwf_ifs025', 8, 60)] });
    expect(html).toContain('Best match (used here)');
    expect(rows(html)).toBe(3);
  });

  it('tags the average Nebulis shows, and leaves best match out beside it', () => {
    const html = card({ models: [model('nebulis', 7, 60), ...DATA.models] });
    expect(html).toContain('Nebulis (average of six models) (used here)');
    expect(html).not.toContain('Best match');
    expect(html).not.toContain('ICON (used here)');
  });

  it('says so when no model is clearly ahead', () => {
    const html = card({ models: [model('nebulis', 7, 60), model('ecmwf_ifs025', 8, 60)], best: null });
    expect(html).toContain('Not enough cloudy hours yet to say which model is best here.');
    expect(rows(html)).toBe(3);
  });

  it('does not praise a best model that only guesses', () => {
    const html = card({ models: [model('ecmwf_ifs025', 5, 35)] });
    expect(html).toContain('No weather model does better than chance here so far.');
    expect(html).not.toContain('sees the clouds best');
  });

  it('says what is missing: nights, the past forecasts, or frames', () => {
    const none = { models: DATA.models.map(m => ({ ...m, skill: null })), best: null };
    expect(card({ ...none, nights: 3, hours: 12, cloudyHours: 2 })).toContain('Checked on 3 nights so far: 2 of 12 hours were cloudy.');
    expect(card({ ...none, loading: { done: 12, total: 40 } })).toContain('Fetching past forecasts: 12 of 40 days.');
    const failed = card({ ...none, fetchFailed: true });
    expect(failed).toContain('could not be fetched');
    expect(failed).not.toContain('Checked on');
    expect(card({ ...none, nights: 0, hours: 0, cloudyHours: 0 })).toContain('Nothing to check yet.');
  });
});

describe('ForecastVsFrames', () => {
  it('sets the night\'s forecast beside its frames', () => {
    const html = show(['forecast-verification', 's', '2026-09-05'], DATA, <ForecastVsFrames night="2026-09-05" siteId="s" className="" />);
    for (const text of ['50% cloud', 'Best model here', 'ECMWF, 40% cloud', '1 of 3 hours cloudy']) expect(html).toContain(text);
  });
});
