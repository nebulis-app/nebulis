import { describe, it, expect } from 'vitest';
import {
  buildObjectMedia,
  formatLabel,
  DEFAULT_MEDIA_QUERY,
  type MediaItem,
  type MediaQuery,
  type NightRecords,
} from '../../server/lib/library/objectMedia';
import type { NightSetting } from '../../server/lib/library/nightRecord';

const SEESTAR = { id: 't1', name: 'SeeStar S50', color: '#f59e0b' };
const DWARF = { id: 't2', name: 'Dwarf 3', color: '#38bdf8' };

let n = 0;
function item(over: Partial<MediaItem>): MediaItem {
  n += 1;
  return {
    id: `item-${n}`,
    kind: 'telescope',
    objectId: 'M31',
    name: `file-${n}.jpg`,
    date: '2026-10-03',
    telescope: SEESTAR,
    exposure: '10s',
    filter: null,
    panel: null,
    frameCount: null,
    format: 'JPEG',
    size: 1000,
    capturedAt: `20261003-0000${String(n).padStart(2, '0')}`,
    isFavorite: false,
    previewable: true,
    path: `M31/file-${n}.jpg`,
    thumbUrl: null,
    previewUrl: null,
    downloadUrl: '/x',
    isImage: true,
    isFits: false,
    ...over,
  };
}

const q = (over: Partial<MediaQuery> = {}): MediaQuery => ({ ...DEFAULT_MEDIA_QUERY, ...over });

type Shot = Partial<NightSetting> & { exposureSec: number | null; frames: number; here?: number };
/** Night records with these settings, by `objectId|night`. `here` is how many of the frames are in the library. */
function recordOf(nights: Record<string, Shot[]>): NightRecords {
  return new Map(Object.entries(nights).map(([key, shots]) => {
    const settings = shots.map(({ frames, here = 0, telescopeId = SEESTAR.id, filter = null, exposureSec }): NightSetting => ({
      telescopeId, filter, exposureSec, shotFrames: frames, shotSec: frames * (exposureSec ?? 0), hereFrames: here, hereSec: here * (exposureSec ?? 0),
    }));
    const total = (of: (s: NightSetting) => number) => settings.reduce((sum, s) => sum + of(s), 0);
    return [key, {
      night: key.split('|')[1]!, state: 'pictured' as const, settings, unknownFrames: 0,
      shotFrames: total(x => x.shotFrames), shotSec: total(x => x.shotSec), hereFrames: total(x => x.hereFrames), hereSec: total(x => x.hereSec),
      parts: settings.map(x => ({ ...x, source: x.hereFrames >= x.shotFrames ? 'subs' as const : 'stacks' as const, unknownFrames: 0 })),
    }];
  }));
}

function sample(): MediaItem[] {
  const subs = Array.from({ length: 20 }, () =>
    item({ kind: 'sub', format: 'FITS', isImage: false, isFits: true, date: '2026-10-03', filter: 'Ha', frameCount: 1 }));
  return [
    ...subs,
    item({ kind: 'telescope', date: '2026-10-03' }),
    item({ kind: 'telescope', date: '2026-09-28', telescope: DWARF }),
    item({ kind: 'processed', date: '2026-10-03', telescope: null, isFavorite: true }),
    item({ kind: 'processed', date: null, telescope: null, runDates: ['2026-09-28', '2026-10-03'] }),
    item({ kind: 'project', date: null, telescope: null, format: 'ZIP', isImage: false }),
    item({ kind: 'video', date: '2026-09-28', telescope: DWARF, format: 'MP4', isImage: false }),
  ];
}

describe('formatLabel', () => {
  it('maps known extensions and falls back to the upper-cased extension', () => {
    expect(formatLabel('a.jpg')).toBe('JPEG');
    expect(formatLabel('a.TIF')).toBe('TIFF');
    expect(formatLabel('a.fits')).toBe('FITS');
    expect(formatLabel('a.xyz')).toBe('XYZ');
    expect(formatLabel('noext')).toBe('FILE');
  });
});

describe('the frames and time of a group come from the night record', () => {
  const night = '2026-10-05';
  const stackFile = (over: Partial<MediaItem> = {}) => item({ kind: 'telescope', date: night, frameCount: 999, exposure: '10.0s', ...over });
  const subFile = (over: Partial<MediaItem> = {}) => item({ kind: 'sub', date: night, frameCount: 1, exposure: '10.0s', ...over });

  it('takes the night as recorded, whatever the files here are named', () => {
    const items = [stackFile(), subFile(), subFile(), item({ kind: 'processed', date: night, telescope: null })];
    const [group] = buildObjectMedia(items, q(), recordOf({ [`M31|${night}`]: [{ exposureSec: 10, frames: 100, here: 2 }] })).groups;
    expect(group).toMatchObject({ frames: 100, integrationSec: 1000, integrationSource: 'stacks', exposure: '10.0s', subCount: 2 });
  });

  it('says where the figures come from, and names an exposure only when there is one', () => {
    const [group] = buildObjectMedia([subFile()], q(), recordOf({ [`M31|${night}`]: [{ exposureSec: 10, frames: 3, here: 3 }, { exposureSec: 20, frames: 1, here: 1 }] })).groups;
    expect(group).toMatchObject({ frames: 4, integrationSec: 50, integrationSource: 'subs', exposure: null });
  });

  it('names the exposure of the record, not the one in a file name that says something else', () => {
    const [group] = buildObjectMedia([subFile()], q(), recordOf({ [`M31|${night}`]: [{ exposureSec: 20, frames: 1, here: 1 }] })).groups;
    expect(group).toMatchObject({ exposure: '20s', integrationSec: 20 });
  });

  it('counts frames whose exposure is not known, without time', () => {
    const [group] = buildObjectMedia([subFile({ exposure: null })], q(), recordOf({ [`M31|${night}`]: [{ exposureSec: null, frames: 5, here: 5 }] })).groups;
    expect(group).toMatchObject({ frames: 5, integrationSec: null, integrationSource: null, exposure: null });
  });

  it('shows on the Sub-frames tab what is here', () => {
    const [group] = buildObjectMedia([stackFile(), subFile()], q({ kind: 'sub' }), recordOf({ [`M31|${night}`]: [{ exposureSec: 10, frames: 100, here: 1 }] })).groups;
    expect(group).toMatchObject({ frames: 1, integrationSec: 10, integrationSource: 'subs' });
  });

  it('adds up the objects of a night, and names the ones its captures sit under', () => {
    const items = [stackFile({ objectId: 'M31_mosaic' }), subFile({ objectId: 'M31_mosaic' }), item({ kind: 'processed', objectId: 'M31', date: night })];
    const [group] = buildObjectMedia(items, q(), recordOf({
      [`M31_mosaic|${night}`]: [{ exposureSec: 10, frames: 200, here: 1 }], [`M31|${night}`]: [],
    })).groups;
    expect(group).toMatchObject({ frames: 200, integrationSec: 2000, objectIds: ['M31_mosaic'] });
  });

  describe('two telescopes and two filters', () => {
    const records = recordOf({ [`M31|${night}`]: [
      { exposureSec: 10, frames: 100, filter: 'Ha' }, { exposureSec: 10, frames: 50, filter: 'OIII' },
      { exposureSec: 60, frames: 7, here: 7, telescopeId: DWARF.id, filter: 'Ha' },
    ] });
    const items = [
      stackFile({ filter: 'Ha' }), stackFile({ filter: 'OIII' }),
      ...Array.from({ length: 7 }, () => subFile({ telescope: DWARF, filter: 'H-alpha', exposure: '60s' })),
    ];
    const figures = (over: Partial<MediaQuery>) => Object.fromEntries(
      buildObjectMedia(items, q(over), records).groups.map(g => [g.key, [g.frames, g.integrationSec]]));

    it('divides them when the list is grouped or narrowed that way, and always adds up to the night', () => {
      expect(figures({})).toEqual({ [night]: [157, 1920] });
      expect(figures({ group: 'telescope' })).toEqual({ t1: [150, 1500], t2: [7, 420] });
      expect(figures({ telescope: 't2' })).toEqual({ [night]: [7, 420] });
      expect(figures({ filter: 'OIII' })).toEqual({ [night]: [50, 500] });
      const byFilter = Object.values(figures({ group: 'filter' }));
      expect(byFilter.reduce((sum, [frames]) => sum + frames!, 0)).toBe(157);
      expect(figures({ group: 'filter' }).OIII).toEqual([50, 500]);
    });
  });
});

describe('buildObjectMedia', () => {
  it('counts every kind, after filters, and sums to all', () => {
    const r = buildObjectMedia(sample(), q());
    expect(r.counts).toMatchObject({ all: 26, sub: 20, telescope: 2, processed: 2, project: 1, video: 1 });
  });

  it('keeps the tab totals for the whole object while a night filter narrows the counts', () => {
    const whole = buildObjectMedia(sample(), q());
    const night = [...new Set(sample().map(i => i.date).filter((d): d is string => !!d))][0];
    const one = buildObjectMedia(sample(), q({ night }));
    // Filtering to one night shrinks what is listed...
    expect(one.counts.all).toBeLessThan(whole.counts.all);
    // ...but not the tab badges, which describe the object: 113 frames on one night must not read as the object's total.
    expect(one.totals).toEqual(whole.totals);
    expect(one.totals.all).toBe(sample().length);
    expect(Object.values(one.totals).reduce((sum, count, i) => (Object.keys(one.totals)[i] === 'all' ? sum : sum + count), 0)).toBe(one.totals.all);
  });

  it('caps sub-frames per group in the All tab but not in the Sub-frames tab', () => {
    const all = buildObjectMedia(sample(), q({ subPreview: 6 }));
    expect(all.items.filter(i => i.kind === 'sub')).toHaveLength(6);
    const night = all.groups.find(g => g.key === '2026-10-03')!;
    expect(night.subCount).toBe(20);

    const subs = buildObjectMedia(sample(), q({ kind: 'sub', subPreview: 6 }));
    expect(subs.items).toHaveLength(20);
  });

  it('orders pinned groups first, then nights newest first, and puts pictures before sub-frames', () => {
    const r = buildObjectMedia(sample(), q());
    expect(r.groups.map(g => g.key)).toEqual(['_across', '_projects', '2026-10-03', '2026-09-28']);
    const night = r.items.filter(i => i.groupKey === '2026-10-03').map(i => i.kind);
    expect(night.indexOf('sub')).toBeGreaterThan(night.lastIndexOf('telescope'));
    expect(night.indexOf('processed')).toBeLessThan(night.indexOf('telescope'));
  });

  it('reverses the night order for oldest-first', () => {
    const r = buildObjectMedia(sample(), q({ sort: 'oldest' }));
    expect(r.groups.map(g => g.key).slice(2)).toEqual(['2026-09-28', '2026-10-03']);
  });

  it('groups by telescope, with the unattributed group last', () => {
    const r = buildObjectMedia(sample(), q({ group: 'telescope' }));
    const keys = r.groups.map(g => g.key);
    expect(keys[0]).toBe('_projects');
    expect(keys[keys.length - 1]).toBe('_none');
    expect(r.groups.find(g => g.key === 't1')?.label).toBe('SeeStar S50');
  });

  it('filters by telescope and excludes items that carry no telescope', () => {
    const r = buildObjectMedia(sample(), q({ telescope: 't2' }));
    expect(r.counts.all).toBe(2);
    expect(r.items.every(i => i.telescope?.id === 't2')).toBe(true);
  });

  it('filters by night, date range, format and favorites', () => {
    expect(buildObjectMedia(sample(), q({ night: '2026-09-28' })).counts.all).toBe(2);
    expect(buildObjectMedia(sample(), q({ from: '2026-10-01' })).counts.all).toBe(22);
    expect(buildObjectMedia(sample(), q({ format: 'MP4' })).counts.all).toBe(1);
    expect(buildObjectMedia(sample(), q({ favorites: true })).counts.all).toBe(1);
  });

  it('computes facets from the tab, ignoring the other active filters', () => {
    const base = buildObjectMedia(sample(), q());
    const filtered = buildObjectMedia(sample(), q({ telescope: 't2' }));
    expect(filtered.facets.telescopes).toEqual(base.facets.telescopes);
    expect(base.facets.telescopes.map(t => [t.id, t.count])).toEqual([['t1', 21], ['t2', 2]]);
    expect(base.facets.filters).toEqual([{ value: 'Ha', count: 20 }]);
  });

  it('scopes facets to the selected tab', () => {
    const r = buildObjectMedia(sample(), q({ kind: 'video' }));
    expect(r.facets.telescopes.map(t => t.id)).toEqual(['t2']);
    expect(r.facets.formats).toEqual([{ value: 'MP4', count: 1 }]);
  });

  it('pages with a stable offset and reports the next one', () => {
    const first = buildObjectMedia(sample(), q({ limit: 5 }));
    expect(first.items).toHaveLength(5);
    expect(first.nextOffset).toBe(5);
    const second = buildObjectMedia(sample(), q({ limit: 5, offset: first.nextOffset! }));
    const ids = new Set([...first.items, ...second.items].map(i => i.id));
    expect(ids.size).toBe(10);
    const last = buildObjectMedia(sample(), q({ limit: 500 }));
    expect(last.nextOffset).toBeNull();
    expect(last.total).toBe(last.items.length);
  });

  it('returns an empty, well-formed result for an object with nothing', () => {
    const r = buildObjectMedia([], q());
    expect(r.items).toEqual([]);
    expect(r.groups).toEqual([]);
    expect(r.counts.all).toBe(0);
    expect(r.nextOffset).toBeNull();
  });

  it('keeps projects in their own group whatever the grouping', () => {
    for (const group of ['night', 'observation', 'telescope', 'filter', 'type', 'none'] as const) {
      const r = buildObjectMedia(sample(), q({ group }));
      expect(r.items.find(i => i.kind === 'project')?.groupKey).toBe('_projects');
    }
  });

  describe('observations (a night at one exposure setting)', () => {
    // Tomas Mansilla's library: one night, 15 s and 30 s sub-frames, plus a processed picture.
    function twoSettings(): MediaItem[] {
      const sub = (exposure: string) => item({ kind: 'sub', format: 'FITS', isImage: false, isFits: true, exposure, frameCount: 1, date: '2026-10-03' });
      return [
        sub('30.0s'), sub('30.0s'), sub('30.0s'), sub('15.0s'), sub('15.0s'),
        item({ kind: 'processed', date: '2026-10-03', telescope: null, exposure: null }),
        item({ kind: 'sub', format: 'FITS', isImage: false, isFits: true, exposure: '30.0s', frameCount: 1, date: '2026-10-04' }),
      ];
    }

    it('splits one night into one group per exposure and keeps the night as the group date', () => {
      const r = buildObjectMedia(twoSettings(), q({ group: 'observation' }), recordOf({
        'M31|2026-10-03': [{ exposureSec: 30, frames: 3, here: 3 }, { exposureSec: 15, frames: 2, here: 2 }],
        'M31|2026-10-04': [{ exposureSec: 30, frames: 1, here: 1 }],
      }));
      const keys = r.groups.map(g => g.key);
      expect(keys).toEqual(expect.arrayContaining(['2026-10-03|30.0s', '2026-10-03|15.0s', '2026-10-04|30.0s', '2026-10-03|']));
      const thirty = r.groups.find(g => g.key === '2026-10-03|30.0s')!;
      expect(thirty).toMatchObject({ date: '2026-10-03', subCount: 3, frames: 3, exposure: '30.0s', integrationSec: 90 });
      expect(r.groups.find(g => g.key === '2026-10-03|15.0s')).toMatchObject({ subCount: 2, integrationSec: 30 });
    });

    it('shares the telescope\'s record of a night over its settings when only some sub-frames were copied', () => {
      const sub = (exposure: string) => item({ kind: 'sub', objectId: 'IC342', exposure, frameCount: 1, date: '2026-02-26' });
      const files = [sub('60s'), sub('60s'), sub('120s'), item({ kind: 'telescope', objectId: 'IC342', exposure: null, date: '2026-02-26' })];
      const record = recordOf({ 'IC342|2026-02-26': [{ exposureSec: 60, frames: 64, here: 2 }, { exposureSec: 120, frames: 20, here: 1 }] });
      const groups = buildObjectMedia(files, q({ group: 'observation' }), record).groups;
      expect(groups.find(g => g.key === '2026-02-26|60s')).toMatchObject({ frames: 64, integrationSec: 3840, exposure: '60s', subCount: 2 });
      expect(groups.find(g => g.key === '2026-02-26|120s')).toMatchObject({ frames: 20, integrationSec: 2400, exposure: '120s' });
      expect(groups.find(g => g.key === '2026-02-26|')).toMatchObject({ frames: 0, integrationSec: null });
    });

    it('keeps the time of a run whose setting no file here carries', () => {
      const files = [
        item({ kind: 'sub', exposure: '60s', frameCount: 1, date: '2026-02-26' }),
        item({ kind: 'telescope', exposure: null, date: '2026-02-26' }),
      ];
      const record = recordOf({ 'M31|2026-02-26': [{ exposureSec: 60, frames: 10, here: 1 }, { exposureSec: 30, frames: 20 }] });
      const groups = buildObjectMedia(files, q({ group: 'observation' }), record).groups;
      expect(groups.find(g => g.key === '2026-02-26|60s')).toMatchObject({ frames: 10, integrationSec: 600 });
      expect(groups.find(g => g.key === '2026-02-26|')).toMatchObject({ frames: 20, integrationSec: 600 });
    });

    it('still reports one night per date', () => {
      expect(buildObjectMedia(twoSettings(), q()).nightCount).toBe(2);
    });

    it('tags every item with its observation key', () => {
      const r = buildObjectMedia(twoSettings(), q({ group: 'observation' }));
      expect(new Set(r.items.filter(i => i.kind === 'sub').map(i => i.groupKey))).toEqual(
        new Set(['2026-10-03|30.0s', '2026-10-03|15.0s', '2026-10-04|30.0s']),
      );
    });
  });
});

describe('mosaic panels', () => {
  const frames = (panel: string, count: number) => Array.from({ length: count }, () =>
    item({ kind: 'sub', objectId: 'M31_mosaic', format: 'FITS', isImage: false, isFits: true, date: '2026-12-02', exposure: '120.0s', frameCount: 1, panel }));

  it('groups sub-frames by panel in reading order, and lists the panels of each group', () => {
    const items = [...frames('2-1', 2), ...frames('1-1', 3), ...frames('1-2', 1), item({ kind: 'sub', format: 'FITS', date: '2026-11-30' })];
    const byPanel = buildObjectMedia(items, q({ kind: 'sub', group: 'panel' }));
    expect(byPanel.groups.map(g => [g.key, g.count])).toEqual([['1-1', 3], ['1-2', 1], ['2-1', 2], ['_none', 1]]);
    expect(byPanel.facets.panels).toEqual([{ value: '1-1', count: 3 }, { value: '1-2', count: 1 }, { value: '2-1', count: 2 }]);
    const byNight = buildObjectMedia(items, q({ kind: 'sub', group: 'night' }));
    expect(byNight.groups.find(g => g.date === '2026-12-02')?.panels).toEqual(['1-1', '1-2', '2-1']);
    expect(byNight.groups.find(g => g.date === '2026-11-30')?.panels).toEqual([]);
  });
});


describe('pictures Nebulis stacked', () => {
  const stack = () => item({
    kind: 'processed', telescope: null, format: 'FITS', isImage: false, isFits: true,
    processed: { source: 'nebulis-stack' } as MediaItem['processed'],
  });
  const finished = () => item({ kind: 'processed', telescope: null });

  it('are listed with the images, not with the processed pictures, for a client that asks', () => {
    const items = [stack(), finished(), item({ kind: 'telescope' })];
    const processed = buildObjectMedia(items, q({ kind: 'processed', stacksAsImages: true }));
    expect(processed.items.map(i => i.id)).toEqual([items[1].id]);
    expect(processed.totals).toMatchObject({ processed: 1, telescope: 2 });
    expect(processed.counts).toMatchObject({ processed: 1, telescope: 2 });
    expect(buildObjectMedia(items, q({ kind: 'telescope', stacksAsImages: true })).items).toHaveLength(2);
    // The record is still a processed image, so delete and download act on it as before.
    expect(buildObjectMedia(items, q({ stacksAsImages: true })).items.find(i => i.id === items[0].id)?.kind).toBe('processed');
  });

  it('stay under Processed for a client that does not ask, so the other apps see no change', () => {
    const items = [stack(), finished()];
    expect(buildObjectMedia(items, q({ kind: 'processed' })).items).toHaveLength(2);
    expect(buildObjectMedia(items, q()).totals).toMatchObject({ processed: 2, telescope: 0 });
  });
});
