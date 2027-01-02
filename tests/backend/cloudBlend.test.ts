import { describe, expect, it } from 'vitest';
import { BLEND_MODELS, agreementOf, blendCloud, blendResponse, capAgreement, nightClouds } from '../../server/lib/cloudBlend';

describe('blendCloud', () => {
  it('averages the models and keeps the middle half and the spread', () => {
    expect(blendCloud([0, 0, 0, 100, 100, 10])).toEqual({ cloud: 35, p25: 0, p75: 78, spread: 46, models: 6 });
  });

  it('needs three models and ignores one with no value', () => {
    expect(blendCloud([10, null, 20, undefined])).toBeNull();
    expect(blendCloud([10, null, 20, 60])).toMatchObject({ cloud: 30, models: 3 });
    expect(blendCloud([10, Number.NaN, 20])).toBeNull();
  });
});

describe('agreementOf', () => {
  it('changes at 20 and 35 points of spread', () => {
    expect([19, 20, 34, 35].map(agreementOf)).toEqual(['agree', 'mostly', 'mostly', 'disagree']);
  });

  it('never says a night three or more days ahead is certain', () => {
    expect(capAgreement('agree', 1)).toBe('agree');
    expect(capAgreement('agree', 2)).toBe('mostly');
    expect(capAgreement('disagree', 3)).toBe('disagree');
    expect(capAgreement(null, 3)).toBeNull();
  });
});

describe('blendResponse', () => {
  const column = (prefix: string, values: (i: number) => unknown[]) =>
    Object.fromEntries(BLEND_MODELS.map((m, i) => [`${prefix}_${m}`, values(i)]));

  it('blends the total and each deck per UTC hour', () => {
    const map = blendResponse({
      time: ['2026-12-30T05:00', '2026-12-30T06:00'],
      ...column('cloud_cover', (i) => [i * 10, i < 2 ? 50 : null]),
      ...column('cloud_cover_low', () => [12, 12]),
      ...column('cloud_cover_mid', () => [null, null]),
      ...column('cloud_cover_high', () => [40, 40]),
    });
    const hour = map.get(Date.parse('2026-12-30T05:00Z') / 3_600_000);
    expect(hour).toMatchObject({ total: { cloud: 25, models: 6 }, low: 12, mid: null, high: 40 });
    // Two models only at 06:00: no blend, so the caller falls back.
    expect(map.size).toBe(1);
  });

  it('gives nothing for a response in another shape', () => {
    expect(blendResponse({}).size).toBe(0);
    expect(blendResponse({ time: ['2026-12-30T05:00'], cloud_cover: [10] }).size).toBe(0);
  });
});

describe('nightClouds', () => {
  const at = (h: number) => Date.parse('2026-12-30T00:00:00Z') + h * 3_600_000;
  const hours = (clouds: number[], spread?: number) =>
    clouds.map((cloudCover, i) => ({ time: new Date(at(i)).toISOString(), cloudCover, ...(spread === undefined ? {} : { cloudSpread: spread }) }));

  it('counts hours at 30% cloud or less and gives the longest clear stretch, cut at the dark window', () => {
    const out = nightClouds(hours([10, 30, 31, 0, 0, 0, 90], 10), { start: at(0), end: at(6) });
    expect(out).toEqual({
      agreement: 'agree', clearHours: 4.5,
      clearStart: new Date(at(2.5)).toISOString(), clearEnd: new Date(at(5.5)).toISOString(),
    });
  });

  it('has no clear hours without a dark window, and no agreement without a spread', () => {
    expect(nightClouds(hours([0, 0, 0]), null)).toEqual({ agreement: null, clearHours: 0, clearStart: null, clearEnd: null });
    expect(nightClouds(hours([40, 40, 40], 40), { start: at(0), end: at(2) })).toEqual({ agreement: 'disagree', clearHours: 0, clearStart: null, clearEnd: null });
  });
});
