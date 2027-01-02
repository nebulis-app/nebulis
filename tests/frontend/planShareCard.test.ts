import { afterEach, describe, expect, it } from 'vitest';
import { buildPlanShareText, drawPlanShareCard, type PlanShareData, type PlanShareStrings } from '../../src/lib/planShare';
import type { PlannedSession } from '../../src/types';

/** The shared plan's date and its elevation chart, on the text export and on the drawn card. */

const strings: PlanShareStrings = {
  title: 'Observation Plan',
  darkWindowLine: (start, end, hours) => `Dark ${start}-${end} (${hours}h)`,
  moonLine: (percent, phase) => `Moon ${percent}% ${phase}`,
  plannedWith: 'Planned with Nebulis',
  timelineLabel: 'Timeline',
  elevationLabel: 'Elevation',
};

const m35 = { objectId: 'M35', objectName: 'M35', ra: 6.15, dec: 24.3, startTime: '2027-01-01T04:00:00Z', endTime: '2027-01-01T06:00:00Z' } as unknown as PlannedSession;

const plan = (over: Partial<PlanShareData> = {}): PlanShareData => ({
  sessions: [m35],
  nightStart: new Date('2027-01-01T01:55:00Z'),
  nightEnd: new Date('2027-01-01T13:05:00Z'),
  date: new Date(2026, 11, 31),
  moonIllumination: null,
  moonPhase: null,
  observerLat: 35.2,
  observerLon: -111.65,
  timezone: 'America/Phoenix',
  ...over,
});

/** A canvas that records what is written on it, at 5px per character: a little wider than the 8px font really is. */
function recorder() {
  const texts: { text: string; x: number; y: number; font: string }[] = [];
  const state: Record<string, unknown> = { font: '' };
  const ctx = new Proxy(state, {
    get: (target, key: string) => {
      if (key === 'measureText') return (text: string) => ({ width: text.length * 5 });
      if (key === 'fillText') return (text: string, x: number, y: number) => { texts.push({ text, x, y, font: String(target.font) }); };
      return key in target ? target[key] : () => ({ addColorStop: () => undefined });
    },
  });
  const canvas = { width: 0, height: 0, style: {}, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, texts };
}

const realZone = process.env.TZ;
afterEach(() => { process.env.TZ = realZone; });

describe('the date on a shared plan', () => {
  // The picked night is a calendar date, so where the browser is must not move it: Central time is an hour ahead of the
  // site, and Auckland and Honolulu are most of a day apart.
  for (const [browser, site] of [['America/Chicago', 'America/Phoenix'], ['Pacific/Auckland', 'Pacific/Honolulu'], ['America/Phoenix', 'Pacific/Auckland']]) {
    for (const hour of [0, 12]) {
      it(`stays Dec 31 with the browser in ${browser}, the site in ${site} and the date at ${hour}:00`, () => {
        process.env.TZ = browser;
        const data = plan({ date: new Date(2026, 11, 31, hour), timezone: site });
        expect(buildPlanShareText(data, strings).split('\n')[0]).toContain('December 31, 2026');
        const { canvas, texts } = recorder();
        drawPlanShareCard(canvas, data, strings, 1);
        expect(texts.map(t => t.text)).toContain('Thu, Dec 31, 2026');
      });
    }
  }
});

describe('the hours under the elevation chart', () => {
  it('leaves room between labels on a long winter night', () => {
    const { canvas, texts } = recorder();
    drawPlanShareCard(canvas, plan(), strings, 1);
    const last = Math.max(...texts.filter(t => /^\d{1,2}:\d{2}/.test(t.text) && t.font.includes('8px')).map(t => t.y));
    const row = texts.filter(t => t.y === last && /^\d{1,2}:\d{2}/.test(t.text)).sort((a, b) => a.x - b.x);
    expect(row.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < row.length; i++) {
      const gap = row[i].x - row[i - 1].x - (row[i].text.length + row[i - 1].text.length) * 5 / 2;
      expect(gap).toBeGreaterThanOrEqual(4);
    }
  });
});
