import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildForecast, type ForecastHour, type NightRating } from '../../server/lib/forecastCache';
import { BLEND_MODELS } from '../../server/lib/cloudBlend';

const TZ = 'America/Chicago';
const LAT = 41.98, LON = -91.67;
const FIRST = '2026-12-29'; // the local day before the evening under test, as past_days=1 sends it

interface Built {
  hourly: ForecastHour[];
  nightRatings: NightRating[];
  sources: { weather: string | null; clouds?: string; haze?: string | null };
}

const pad = (n: number) => String(n).padStart(2, '0');
const stamps = (startUtc: number, count: number) =>
  Array.from({ length: count }, (_, i) => {
    const d = new Date(startUtc + i * 3_600_000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:00`;
  });

/** Best match: 90% cloud all the time. The six models: 0% for four, 60% for two, so 20% on average. */
function stub(opts: { blend?: 'ok' | 'down' | 'none'; bestMatchHole?: number; tempHole?: number; blendHole?: number; tz?: string; haze?: 'down' } = {}) {
  const time = stamps(Date.parse(`${FIRST}T00:00:00Z`), 144);
  const fill = (v: number, hole?: number) => time.map((_, i) => (i === hole ? null : v));
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string | URL) => {
    const u = String(url);
    urls.push(u);
    if (u.includes('models=')) {
      if (opts.blend === 'down') return { ok: false, status: 503, json: async () => ({}) } as Response;
      if (opts.blend === 'none') return { ok: true, json: async () => ({ hourly: { time: [] } }) } as Response;
      const gmt = stamps(Date.parse(`${FIRST}T00:00:00Z`), 168);
      const hourly: Record<string, unknown> = { time: gmt };
      BLEND_MODELS.forEach((m, n) => {
        for (const v of ['cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high']) {
          hourly[`${v}_${m}`] = gmt.map((_, i) => (i === opts.blendHole ? null : n < 4 ? 0 : 60));
        }
      });
      return { ok: true, json: async () => ({ timezone: 'GMT', hourly }) } as Response;
    }
    if (u.includes('air-quality')) {
      if (opts.haze === 'down') return { ok: false, status: 503, json: async () => ({}) } as Response;
      const gmt = stamps(Date.parse(`${FIRST}T00:00:00Z`), 168);
      return { ok: true, json: async () => ({ hourly: { time: gmt, aerosol_optical_depth: gmt.map((_, i) => i / 1000) } }) } as Response;
    }
    if (u.includes('open-meteo')) {
      return { ok: true, json: async () => ({ timezone: opts.tz ?? TZ, hourly: {
        time, cloud_cover: fill(90, opts.bestMatchHole), temperature_2m: fill(5, opts.tempHole), dew_point_2m: fill(-5), relative_humidity_2m: fill(50),
        wind_speed_250hPa: fill(120), wind_gusts_10m: fill(38),
      } }) } as Response;
    }
    return { ok: true, json: async () => ({ init: '2026123000', dataseries: [] }) } as Response;
  });
  return urls;
}

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const build = () => buildForecast(LAT, LON) as unknown as Promise<Built>;

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); at('2026-12-31T05:00:00Z'); /* 23:00 on the 30th */ });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('clouds from six models', () => {
  it('shows the average and how far apart the models are', async () => {
    const urls = stub();
    const data = await build();
    expect(data.sources.clouds).toBe('six-models');
    expect(data.hourly[30]).toMatchObject({ cloudCover: 20, cloudCoverLow: 20, cloudP25: 0, cloudP75: 45, cloudSpread: 28, cloudModels: 6 });
    // Coordinates and nothing else about the person.
    expect(urls.find((u) => u.includes('models='))).toMatch(/latitude=41\.98&longitude=-91\.67/);
  });

  it('works from best match, and says so, when the models cannot be fetched', async () => {
    stub({ blend: 'down' });
    const data = await build();
    expect(data.sources).toMatchObject({ weather: 'open-meteo', clouds: 'best-match' });
    expect(data.hourly[30].cloudCover).toBe(90);
    expect(data.hourly[30]).not.toHaveProperty('cloudSpread');
    expect(data.nightRatings[0].agreement).toBeNull();
  });

  it('lines the models up in a zone half an hour off UTC', async () => {
    stub({ tz: 'Asia/Kolkata', blendHole: 19 });
    const data = await build();
    // Local midnight on the 30th is 18:30 UTC, and carries the 19:00 UTC values, which no model has here.
    const midnight = data.hourly.find((h) => h.time === '2026-12-29T18:30:00.000Z')!;
    expect(midnight.cloudCover).toBe(90);
  });
});

describe('an hour nobody has a value for', () => {
  it('is left out, never shown as clear', async () => {
    stub({ blend: 'none', bestMatchHole: 30 });
    const data = await build();
    expect(data.hourly).toHaveLength(143);
    expect(data.hourly.some((h) => h.cloudCover === 0)).toBe(false);
  });

  it('is left out without a temperature, which used to read 0 degrees', async () => {
    stub({ tempHole: 30 });
    expect((await build()).hourly).toHaveLength(143);
  });
});

describe('after midnight', () => {
  it('still holds the evening and gives the night the same score', async () => {
    stub();
    const evening = await build();
    at('2026-12-31T08:00:00Z'); // 02:00 on the 31st
    const night = await build();
    expect(night.nightRatings[0]).toEqual(evening.nightRatings[0]);
    expect(night.nightRatings[0].date).toBe('2026-12-30');
    expect(night.nightRatings[1].date).toBe('2026-12-31');
    expect(night.hourly.some((h) => h.time === '2026-12-31T01:00:00.000Z')).toBe(true); // 19:00 the evening before
  });

  it('asks for the day before, so the evening is there', async () => {
    const urls = stub();
    await build();
    for (const u of urls.filter((x) => x.includes('open-meteo'))) expect(u).toContain('past_days=1');
  });
});

describe('what a night says about itself', () => {
  it('gives clear hours, when, and how sure', async () => {
    stub();
    const [tonight, next, third] = (await build()).nightRatings;
    expect(tonight.agreement).toBe('mostly');
    expect(tonight.clearHours).toBeGreaterThan(9);
    expect(Date.parse(tonight.clearEnd!)).toBeGreaterThan(Date.parse(tonight.clearStart!));
    expect(next.date).toBe('2026-12-31');
    expect(third.agreement).toBe('mostly');
  });
});

describe('haze, upper wind and gusts', () => {
  it('puts each on its hour', async () => {
    stub();
    const data = await build();
    // Local hour 30 in Chicago is 06:00 UTC on the 30th plus 6: GMT row 36.
    expect(data.hourly[30]).toMatchObject({ upperWind: 120, gusts: 38, aerosol: 0.036 });
    expect(data.sources.haze).toBe('cams');
  });

  it('goes without the haze when it cannot be fetched', async () => {
    stub({ haze: 'down' });
    const data = await build();
    expect(data.hourly[30].aerosol).toBeNull();
    expect(data.sources).toMatchObject({ weather: 'open-meteo', haze: null });
    expect(data.nightRatings.length).toBeGreaterThan(0);
  });
});
