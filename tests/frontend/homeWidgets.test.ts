import { describe, it, expect } from 'vitest';
import {
  BUILT_IN_DASHBOARD_LAYOUTS, HOME_DEFAULT_LAYOUT, HOME_MAX_WIDGETS, HOME_WIDGETS, HOME_WIDGET_LIST,
  averageSeeing, imageForObject, moonInWindow, fitIntoGap, nextClearNight, packLayout, sanitizeHomeLayout, snapSize, widgetSpan,
  type HomeWidgetType,
} from '../../src/components/home/homeWidgets';
import { targetsStillUp, upUntil } from '../../src/lib/tonightLeft';
import en from '../../src/locales/en/home.json';

function get(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((cur, key) => (cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[key] : undefined), obj);
}

describe('Home widget layout', () => {
  it('ships distinct widgets, with the forecast first', () => {
    expect(new Set(HOME_DEFAULT_LAYOUT.map(w => w.type)).size).toBe(HOME_DEFAULT_LAYOUT.length);
    expect(HOME_DEFAULT_LAYOUT.slice(0, 2).map(w => [w.type, w.size.w])).toEqual([['forecast', 9], ['moon', 3]]);
    // The forecast names the next clear night, so its own card is not there to say it twice.
    expect(HOME_DEFAULT_LAYOUT.some(w => w.type === 'bestWindow')).toBe(false);
    expect(HOME_MAX_WIDGETS).toBe(HOME_WIDGET_LIST.length);
    expect(HOME_DEFAULT_LAYOUT.every(w => w.size.w > 0 && w.size.h > 0)).toBe(true);
  });

  it('keeps every built-in dashboard distinct, within the cap and inside the registry', () => {
    for (const [name, layout] of Object.entries(BUILT_IN_DASHBOARD_LAYOUTS)) {
      expect(layout.length, name).toBeLessThanOrEqual(HOME_MAX_WIDGETS);
      expect(new Set(layout.map(w => w.type)).size, name).toBe(layout.length);
      for (const widget of layout) {
        expect(HOME_WIDGETS[widget.type], `${name}: ${widget.type}`).toBeTruthy();
        expect(HOME_WIDGETS[widget.type].sizes).toContainEqual(widget.size);
      }
    }
  });

  it('has an English title for every widget', () => {
    for (const def of HOME_WIDGET_LIST) {
      expect(typeof get(en, def.titleKey), def.type).toBe('string');
    }
  });

  it('drops unknown types, duplicate placements and invalid sizes', () => {
    const cleaned = sanitizeHomeLayout([
      { type: 'weather', size: { w: 99, h: 99 } },
      { type: 'weather', size: { w: 3, h: 3 } },
      { type: 'not-a-widget', size: { w: 1, h: 1 } },
      { type: 'shoot', size: { w: 6, h: 3 } },
      null,
      'nope',
    ]);
    expect(cleaned).toEqual([
      { type: 'weather', size: { w: 3, h: 3 } },
      { type: 'shoot', size: { w: 6, h: 3 } },
    ]);
  });

  it('accepts an intentionally empty board and rejects a non-array', () => {
    expect(sanitizeHomeLayout([])).toEqual([]);
    expect(sanitizeHomeLayout({ widgets: [] })).toBeNull();
    expect(sanitizeHomeLayout('nope')).toBeNull();
  });

  it('clamps the breakpoint spans to the tablet and phone grids', () => {
    expect(widgetSpan(6, 'lg')).toBe(6);
    expect(widgetSpan(6, 'md')).toBe(8);
    expect(widgetSpan(3, 'md')).toBe(4);
    expect(widgetSpan(4, 'md')).toBe(4);
    expect(widgetSpan(12, 'sm')).toBe(1);
  });

  it('lets the small widgets shrink to two columns', () => {
    for (const type of ['lastNight', 'processing', 'catalog', 'bestWindow', 'events', 'suggested'] as const) {
      for (const size of [{ w: 2, h: 1 }, { w: 3, h: 1 }, { w: 2, h: 2 }, { w: 3, h: 2 }]) {
        expect(HOME_WIDGETS[type].sizes, type).toContainEqual(size);
      }
    }
    for (const type of ['iss', 'storage', 'backup'] as const) {
      expect(HOME_WIDGETS[type].sizes, type).toContainEqual({ w: 2, h: 1 });
    }
    expect(widgetSpan(2, 'md')).toBe(2);
  });

  it('snaps a resize to the nearest size the widget offers', () => {
    const { sizes } = HOME_WIDGETS.events;
    const from = { w: 4, h: 2 };
    expect(snapSize(sizes, from, -1, 0, 'both', 'lg')).toEqual({ w: 3, h: 2 });
    expect(snapSize(sizes, from, -2, -1, 'both', 'lg')).toEqual({ w: 2, h: 1 });
    // An edge changes only its own direction, however far the pointer strays on the other.
    expect(snapSize(sizes, from, -2, -1, 'x', 'lg')).toEqual({ w: 2, h: 2 });
    expect(snapSize(sizes, from, -2, -1, 'y', 'lg')).toEqual({ w: 4, h: 2 });
    expect(snapSize(sizes, { w: 3, h: 2 }, -2, -1, 'y', 'lg')).toEqual({ w: 3, h: 1 });
    expect(snapSize(sizes, from, 0, 0, 'both', 'lg')).toEqual(from);
  });

  const tile = (type: HomeWidgetType, w: number, h: number) => ({ type, size: { w, h } });
  // Row one is Sky events and Next clear night, leaving three columns free; Last night wraps below.
  const gappy = [tile('events', 6, 2), tile('bestWindow', 3, 2), tile('lastNight', 4, 2)];

  it('packs widgets the way the dense grid draws them', () => {
    expect(packLayout(gappy, 'lg').map(p => [p.x, p.y])).toEqual([[0, 0], [6, 0], [0, 2]]);
    // A small widget moves up into the gap.
    expect(packLayout([...gappy, tile('iss', 3, 1)], 'lg')[3]).toMatchObject({ x: 9, y: 0 });
  });

  it('shrinks a widget dragged into a gap it is too wide for', () => {
    const next = fitIntoGap(gappy, 'lastNight', { w: 4, h: 2 }, { x: 10, y: 1 }, 'lg');
    expect(next?.map(w => [w.type, w.size.w, w.size.h])).toEqual([['events', 6, 2], ['bestWindow', 3, 2], ['lastNight', 3, 2]]);
    expect(packLayout(next!, 'lg')[2]).toMatchObject({ x: 9, y: 0 });
  });

  it('leaves the board alone where there is no gap, or none big enough', () => {
    expect(fitIntoGap(gappy, 'lastNight', { w: 4, h: 2 }, { x: 2, y: 0 }, 'lg')).toBeNull();
    // Tonight's targets cannot be drawn three columns wide.
    expect(fitIntoGap([...gappy.slice(0, 2), tile('targetGrid', 12, 5)], 'targetGrid', { w: 12, h: 5 }, { x: 10, y: 0 }, 'lg')).toBeNull();
    expect(fitIntoGap(gappy, 'lastNight', { w: 4, h: 2 }, { x: 10, y: 9 }, 'lg')).toBeNull();
  });

  it('picks the newest picture of an object and its variants, a processed one first', () => {
    const image = (objectId: string, date: string, isProcessed = false) => ({ objectId, date, isProcessed });
    const images = [image('IC1805', '2026-11-12'), image('IC1805_mosaic', '2026-11-23'), image('IC1805', '2026-11-23', true), image('M42', '2026-12-01')];
    expect(imageForObject(images, { id: 'IC1805', variants: [{ objectId: 'IC1805_mosaic' }] })).toEqual(images[2]);
    expect(imageForObject(images, { id: 'M31' })).toBeNull();
  });

  it('takes the deepest stack of a night, not a short mosaic panel', () => {
    const stack = (name: string) => ({ objectId: 'M42', date: '2026-11-23', isProcessed: false, name });
    const images = [stack('Stacked_16_M42 r1c1_30.0s_LP.jpg'), stack('Stacked_240_Orion Nebula_30.0s_LP.jpg'), stack('Stacked_15_M42 r2c1_30.0s_LP.jpg')];
    expect(imageForObject(images, { id: 'M42' })).toEqual(images[1]);
  });

  it('points to the next night worth setting up for', () => {
    const night = (date: string, score: number) => ({ date, score });
    const ratings = [night('2026-12-07', 26), night('2026-12-09', 72), night('2026-12-08', 40), night('2026-12-10', 90)];
    expect(nextClearNight(55, '2026-12-07', ratings)).toEqual({ kind: 'tonight' });
    expect(nextClearNight(26, '2026-12-07', ratings)).toEqual({ kind: 'later', night: ratings[1] });
    expect(nextClearNight(26, '2026-12-07', [ratings[0], ratings[2]])).toEqual({ kind: 'none', best: ratings[2], count: 1 });
    expect(nextClearNight(26, '2026-12-07', [ratings[0]])).toEqual({ kind: 'none', best: null, count: 0 });
  });

  it('says what the Moon does while the sky is dark', () => {
    const hour = 3_600_000;
    const night = (rise: number | null, set: number | null, upAtStart?: boolean) => {
      const iso = (h: number | null) => (h === null ? null : new Date(h * hour).toISOString());
      return moonInWindow({ moonRise: iso(rise), moonSet: iso(set) }, 0, 10 * hour, upAtStart);
    };
    expect(night(12, 20)).toEqual({ kind: 'down' });
    expect(night(12, -1)).toEqual({ kind: 'down' });
    expect(night(-2, 11)).toEqual({ kind: 'up' });
    expect(night(-4, 3)).toEqual({ kind: 'sets', at: 3 * hour });
    expect(night(7, 20)).toEqual({ kind: 'rises', at: 7 * hour });
    // Up at dusk, down for a while, up again: what happens first is what is said.
    expect(night(7, 3)).toEqual({ kind: 'sets', at: 3 * hour });
    // Near the poles it can do neither for days; the forecast's hours still know where it is.
    expect(night(null, null, true)).toEqual({ kind: 'up' });
    expect(night(null, null, false)).toEqual({ kind: 'down' });
    expect(night(null, null)).toBeNull();
  });

  it('averages tonight\'s seeing and keeps it on the scale', () => {
    expect(averageSeeing([{ seeing: 2 }, { seeing: 3 }, { seeing: null }])).toBe(3);
    expect(averageSeeing([{ seeing: 8 }])).toBe(5);
    expect(averageSeeing([])).toBeNull();
  });
});

describe('targets after dark', () => {
  const at = (h: number) => Date.UTC(2026, 11, 23, h);
  const iso = (h: number) => new Date(at(h)).toISOString();
  const dark = { start: at(0), end: at(11) };
  const early = { id: 'early', maxAltTime: iso(1), setsAt: iso(5) };
  const late = { id: 'late', maxAltTime: iso(9), setsAt: iso(11) };
  const unknown = { id: 'unknown', maxAltTime: iso(3), setsAt: null };
  const all = [early, late, unknown];

  it('keeps every target until it is dark, and once the night is over', () => {
    expect(targetsStillUp(all, at(-3), dark)).toBe(all);
    expect(targetsStillUp(all, at(11), dark)).toBe(all);
    expect(targetsStillUp(all, at(7), null)).toBe(all);
  });

  it('drops a target that has set or has less than an hour left', () => {
    expect(targetsStillUp(all, at(3), dark)).toHaveLength(3);
    expect(targetsStillUp(all, at(4) + 60_000, dark).map(t => t.id)).toEqual(['late', 'unknown']);
    expect(targetsStillUp(all, at(7), dark).map(t => t.id)).toEqual(['late', 'unknown']);
  });

  it('in the last hour keeps what lasts until dawn', () => {
    expect(targetsStillUp(all, at(10) + 40 * 60_000, dark).map(t => t.id)).toEqual(['late', 'unknown']);
  });

  it('gives an end time only to a target whose peak is over', () => {
    expect(upUntil(early, at(3))?.getTime()).toBe(at(5));
    expect(upUntil(late, at(3))).toBeNull();
    expect(upUntil(early, at(6))).toBeNull();
    expect(upUntil(unknown, at(6))).toBeNull();
  });
});
