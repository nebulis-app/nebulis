import { describe, it, expect } from 'vitest';
import {
  buildObjectMedia,
  formatLabel,
  DEFAULT_MEDIA_QUERY,
  type MediaItem,
  type MediaQuery,
} from '../../server/lib/library/objectMedia';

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

describe('stack-derived frames and integration', () => {
  it('reads frames and integration from the stacked files when a night has no sub-frames, counting a stack once', () => {
    const r = buildObjectMedia([
      item({ kind: 'telescope', date: '2026-10-05', name: 'Stacked_120_M31_10.0s_IRCUT_20261005-220000.jpg', frameCount: 120, exposure: '10.0s' }),
      item({ kind: 'telescope', date: '2026-10-05', name: 'Stacked_120_M31_10.0s_IRCUT_20261005-220000.fit', frameCount: 120, exposure: '10.0s', format: 'FITS', isImage: false, isFits: true }),
      item({ kind: 'telescope', date: '2026-10-05', name: 'Stacked_30_M31_20.0s_IRCUT_20261005-230000.jpg', frameCount: 30, exposure: '20.0s' }),
      item({ kind: 'processed', date: '2026-10-05', telescope: null }),
    ], q({ group: 'night' }));
    const night = r.groups.find(g => g.date === '2026-10-05');
    expect(night).toMatchObject({ frames: 150, integrationSec: 1800, integrationSource: 'stacks', exposure: null, subCount: 0 });
  });

  it('says nothing for a stack whose name carries no frame count', () => {
    const r = buildObjectMedia([item({ kind: 'telescope', date: '2026-10-05', frameCount: null })], q({ group: 'night' }));
    expect(r.groups[0]).toMatchObject({ frames: 0, integrationSec: null, integrationSource: null });
  });

  const partNight = (stackFrames: number) => [
    ...Array.from({ length: 2 }, () => item({ kind: 'sub', date: '2026-10-05', frameCount: 1 })),
    item({ kind: 'telescope', date: '2026-10-05', frameCount: stackFrames }),
  ];

  it('reads the stacks when only some of the night\'s sub-frames were synced', () => {
    const [night] = buildObjectMedia(partNight(100), q({ group: 'night' })).groups;
    expect(night).toMatchObject({ frames: 100, integrationSec: 1000, integrationSource: 'stacks', subCount: 2 });
  });

  it('keeps the sub-frames when they add up to more than the stack', () => {
    const [night] = buildObjectMedia(partNight(1), q({ group: 'night' })).groups;
    expect(night).toMatchObject({ frames: 2, integrationSec: 20, integrationSource: 'subs' });
  });

  it("reads the device's own record of a night when it is the longer one", () => {
    const record = new Map([['M31|2026-10-05', { frames: 45, integrationSec: 2700 }]]);
    const items = [item({ kind: 'telescope', date: '2026-10-05', frameCount: null })];
    for (const group of ['night', 'observation'] as const) {
      const [night] = buildObjectMedia(items, q({ group }), record).groups;
      expect(night).toMatchObject({ frames: 45, integrationSec: 2700, integrationSource: 'stacks' });
    }
  });

  it('credits a re-stack with what is new, object by object', () => {
    const stack = (objectId: string, name: string, frameCount: number) =>
      item({ kind: 'telescope', objectId, date: '2026-10-05', name, frameCount });
    const [night] = buildObjectMedia([
      stack('M31', 'Stacked_120_M31_10.0s_IRCUT_20261005-220000.fit', 120),
      stack('M31', 'DSO_Stacked_900_M31_10.0s_20261005_230000.fit', 900),
      // The variant has only its re-stack for this night, so that is its record.
      stack('M31_mosaic', 'DSO_Stacked_30_M31_10.0s_20261005_230000.fit', 30),
    ], q({ group: 'night' })).groups;
    expect(night).toMatchObject({ frames: 930, integrationSec: 9300 });
  });

  it('credits a re-stack whose exposure group is only part of a night', () => {
    const r = buildObjectMedia([
      item({ kind: 'telescope', date: '2026-10-05', name: 'Stacked_10_M31_60.0s_IRCUT_20261005-220000.fit', frameCount: 10, exposure: '60s' }),
      item({ kind: 'telescope', date: '2026-10-05', name: 'Stacked_20_M31_30.0s_IRCUT_20261005-230000.fit', frameCount: 20, exposure: '30s' }),
      item({ kind: 'telescope', date: '2026-10-05', name: 'DSO_Stacked_20_M31_30.0s_20261006_030000.fit', frameCount: 20, exposure: '30s' }),
    ], q({ group: 'observation' }));
    expect(r.groups.reduce((n, g) => n + (g.integrationSec ?? 0), 0)).toBe(1200);
    expect(r.groups.reduce((n, g) => n + g.frames, 0)).toBe(30);
  });

  it('shows no time for a re-stack that only repeats the night before', () => {
    const r = buildObjectMedia([
      item({ kind: 'telescope', date: '2026-10-05', name: 'Stacked_10_M31_10.0s_IRCUT_20261005-220000.fit', frameCount: 10 }),
      item({ kind: 'telescope', date: '2026-10-06', name: 'DSO_Stacked_10_M31_10.0s_20261006_075300.fit', frameCount: 10 }),
    ], q({ group: 'night' }));
    expect(r.groups.map(g => [g.date, g.integrationSec])).toEqual([['2026-10-06', null], ['2026-10-05', 100]]);
  });

  it('works out each object of a night on its own, as the integration card does', () => {
    const [night] = buildObjectMedia([
      item({ kind: 'telescope', objectId: 'M31', date: '2026-10-05', frameCount: 100 }),
      item({ kind: 'sub', objectId: 'M31_mosaic', date: '2026-10-05', frameCount: 200 }),
    ], q({ group: 'night' })).groups;
    // 1,000 s of stack for one and 2,000 s of sub-frames for the other. Not the larger of the two sums.
    expect(night).toMatchObject({ frames: 300, integrationSec: 3000 });
  });

  it("names the objects a night's captures sit under, leaving finished pictures out", () => {
    const [night] = buildObjectMedia([
      item({ kind: 'sub', objectId: 'M31_mosaic', date: '2026-10-05' }),
      item({ kind: 'sub', objectId: 'M31_mosaic', date: '2026-10-05' }),
      item({ kind: 'processed', objectId: 'M31', date: '2026-10-05' }),
    ], q({ group: 'night' })).groups;
    expect(night.objectIds).toEqual(['M31_mosaic']);
  });

  it("takes the device's record over the stacks, as the integration card does", () => {
    const record = new Map([['M31|2026-10-05', { frames: 50, integrationSec: 500 }]]);
    const [night] = buildObjectMedia(
      [item({ kind: 'telescope', date: '2026-10-05', frameCount: 100 })], q({ group: 'night' }), record,
    ).groups;
    expect(night).toMatchObject({ frames: 50, integrationSec: 500 });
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
    expect(night.frames).toBe(20);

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
      const r = buildObjectMedia(twoSettings(), q({ group: 'observation' }));
      const keys = r.groups.map(g => g.key);
      expect(keys).toEqual(expect.arrayContaining(['2026-10-03|30.0s', '2026-10-03|15.0s', '2026-10-04|30.0s', '2026-10-03|']));
      const thirty = r.groups.find(g => g.key === '2026-10-03|30.0s')!;
      expect(thirty).toMatchObject({ date: '2026-10-03', subCount: 3, frames: 3, exposure: '30.0s', integrationSec: 90 });
      expect(r.groups.find(g => g.key === '2026-10-03|15.0s')).toMatchObject({ subCount: 2, integrationSec: 30 });
    });

    it('shares the telescope\'s record of a night over its settings when only some sub-frames were copied', () => {
      const sub = (exposure: string) => item({ kind: 'sub', objectId: 'IC342', exposure, frameCount: 1, date: '2026-02-26' });
      const files = [sub('60s'), sub('60s'), sub('120s'), item({ kind: 'telescope', objectId: 'IC342', exposure: null, date: '2026-02-26' })];
      const record = new Map([['IC342|2026-02-26', { frames: 84, integrationSec: 6240, runs: [{ exposureSec: 60, frames: 64 }, { exposureSec: 120, frames: 20 }] }]]);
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
      const record = new Map([['M31|2026-02-26', { frames: 30, integrationSec: 1200, runs: [{ exposureSec: 60, frames: 10 }, { exposureSec: 30, frames: 20 }] }]]);
      const groups = buildObjectMedia(files, q({ group: 'observation' }), record).groups;
      expect(groups.find(g => g.key === '2026-02-26|60s')).toMatchObject({ frames: 10, integrationSec: 600 });
      expect(groups.find(g => g.key === '2026-02-26|')).toMatchObject({ frames: 20, integrationSec: 600 });
    });

    it('adds up to the same night as the list by night', () => {
      const files = [
        ...Array.from({ length: 10 }, () => item({ kind: 'sub', exposure: '10.0s', frameCount: 1, date: '2026-02-26' })),
        ...Array.from({ length: 10 }, () => item({ kind: 'sub', exposure: '30.0s', frameCount: 1, date: '2026-02-26' })),
        item({ kind: 'telescope', exposure: '10.0s', frameCount: 20, date: '2026-02-26' }),
      ];
      const total = (group: 'night' | 'observation') => buildObjectMedia(files, q({ group })).groups.reduce((n, g) => n + (g.integrationSec ?? 0), 0);
      expect(total('night')).toBe(400);
      expect(total('observation')).toBe(400);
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
