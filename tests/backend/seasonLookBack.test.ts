import { describe, it, expect } from 'vitest';
import { previousRange, momentsOf, highlightsOf, type HighlightInput, type NightTotal } from '../../server/lib/seasonLookBack';

const night = (date: string, hours: number, telescopeIds: string[] = [], objectId = 'M31'): NightTotal =>
  ({ night: date, exposureSec: hours * 3600, telescopeIds, objectId });

describe('the period a season is compared with', () => {
  it('is the year before for a finished calendar year', () => {
    expect(previousRange('2025-01-01', '2025-12-31', '2026-12-11')).toEqual({ from: '2024-01-01', to: '2024-12-31', year: 2024, partial: false });
  });

  it('stops at the same date for a year still running', () => {
    expect(previousRange('2026-01-01', '2026-12-31', '2026-12-11')).toEqual({ from: '2025-01-01', to: '2025-12-11', year: 2025, partial: true });
    // 29 February has no twin the year before.
    expect(previousRange('2028-01-01', '2028-12-31', '2028-02-29')?.to).toBe('2027-02-28');
  });

  it('is the same number of nights just before any other range', () => {
    expect(previousRange('2026-03-01', '2026-03-10', '2026-12-11')).toEqual({ from: '2026-02-19', to: '2026-02-28', year: null, partial: false });
  });

  it('is nothing for a range that has not started', () => {
    expect(previousRange('2027-01-01', '2027-12-31', '2026-12-11')).toBeNull();
  });
});

describe('the moments of a season', () => {
  const name = (id: string) => ({ a: 'Refractor', b: 'Seestar' })[id];

  it('finds the longest night, but not when there was only one', () => {
    const nights = [night('2026-01-01', 2), night('2026-02-01', 5, [], 'M42')];
    expect(momentsOf(nights, '2026-01-01', '2026-12-31', name)).toContainEqual({ kind: 'longestNight', night: '2026-02-01', objectId: 'M42', exposureSec: 18000 });
    expect(momentsOf(nights.slice(0, 1), '2026-01-01', '2026-12-31', name)).toEqual([]);
  });

  it('marks the first night with a telescope only in the period it happened', () => {
    const nights = [night('2025-05-01', 1, ['a']), night('2026-05-01', 1, ['a', 'b', 'gone'])];
    const firsts = momentsOf(nights, '2026-01-01', '2026-12-31', name).filter(m => m.kind === 'firstLight');
    // `a` was first used in 2025, and a deleted telescope has no name to show.
    expect(firsts).toEqual([{ kind: 'firstLight', night: '2026-05-01', objectId: 'M31', telescopeName: 'Seestar' }]);
  });

  it('marks each hundred hours the library passed in the period, counting what came before', () => {
    const nights = [night('2025-01-01', 95), night('2026-01-01', 10), night('2026-06-01', 200)];
    const passed = momentsOf(nights, '2026-01-01', '2026-12-31', name).filter(m => m.kind === 'hours');
    expect(passed.map(m => [m.night, m.kind === 'hours' && m.hours])).toEqual([['2026-01-01', 100], ['2026-06-01', 300]]);
  });
});

describe('the pictures at the top', () => {
  const object = (objectId: string, hours: number, nights: number) =>
    ({ objectId, name: objectId, exposureSec: hours * 3600, nights, thumbnailUrl: `/thumb/${objectId}`, previewUrl: `/large/${objectId}`, isReference: false });
  const image = (objectId: string, day: string, path = `${objectId}-${day}.jpg`, shown = true) =>
    ({ objectId, objectName: objectId, path, addedAt: day, url: shown ? `/grid/${path}` : null, previewUrl: shown ? `/full/${path}` : null });
  const input = (over: Partial<HighlightInput>): HighlightInput => ({ objects: [], images: [], bestNights: [], favorites: new Set(), ...over });
  const kinds = (i: HighlightInput) => highlightsOf(i).map(h => `${h.kind}:${h.objectId}`);

  it('gives each tile its own reason and its own object', () => {
    const tiles = input({
      objects: [object('M31', 14, 6), object('M42', 8, 4), object('M51', 2, 1), object('M13', 1, 1)],
      images: [image('NGC7000', '2026-03-01')],
      favorites: new Set(['NGC7000-2026-03-01.jpg']),
      // M31 had the most time that night too, so the tile goes to the other object of the same night.
      bestNights: [{ night: '2026-08-01', score: 91, objects: [{ objectId: 'M31', name: 'M31' }, { objectId: 'M51', name: 'M51' }] }],
    });
    // M31 leads both hours and nights, so "most nights" goes to the runner-up.
    expect(kinds(tiles)).toEqual(['mostTime:M31', 'mostNights:M42', 'favorite:NGC7000', 'bestNight:M51']);
  });

  it('shows a favorite of the object, else its newest picture, else its thumbnail', () => {
    const images = [image('M31', '2026-01-01'), image('M31', '2026-02-01'), image('M42', '2026-01-01', 'raw.xisf', false)];
    const objects = [object('M31', 5, 3), object('M42', 1, 2)];
    expect(highlightsOf(input({ objects, images }))[0]).toMatchObject({ url: '/grid/M31-2026-02-01.jpg', favorite: false });
    expect(highlightsOf(input({ objects, images, favorites: new Set(['M31-2026-01-01.jpg']) }))[0]).toMatchObject({ url: '/grid/M31-2026-01-01.jpg', favorite: true });
    // XISF cannot be shown.
    expect(highlightsOf(input({ objects, images }))[1]).toMatchObject({ url: '/thumb/M42', previewUrl: '/large/M42' });
  });

  it('says when a picture is a catalog photo, and never of one the user made', () => {
    const tiles = highlightsOf(input({
      objects: [{ ...object('M31', 9, 2), isReference: true }, { ...object('M42', 8, 4), isReference: true }],
      images: [image('M42', '2026-02-01')],
    }));
    expect(tiles.map(h => [h.objectId, h.isReference])).toEqual([['M31', true], ['M42', false]]);
  });

  it('leaves out a tile with nothing to say', () => {
    // One night is not "most nights", and a night with no weather has no score.
    const tiles = input({ objects: [object('M31', 5, 1), object('M42', 1, 1)], bestNights: [{ night: '2026-08-01', score: null, objects: [{ objectId: 'M42', name: 'M42' }] }] });
    expect(kinds(tiles)).toEqual(['mostTime:M31']);
  });

  it('falls back to the latest picture when nothing else qualifies', () => {
    expect(kinds(input({ images: [image('M31', '2026-01-01'), image('M42', '2026-02-01')] }))).toEqual(['latest:M42']);
    expect(kinds(input({}))).toEqual([]);
  });
});
