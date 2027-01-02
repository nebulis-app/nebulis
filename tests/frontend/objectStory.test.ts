import { describe, it, expect } from 'vitest';
import type { ProcessedImage } from '../../src/types';
import type { ObservationSummary } from '../../src/lib/api/observations';
import type { IntegrationBreakdown } from '../../src/lib/api/library';
import {
  chosenCover, DEFAULT_STORY_OPTIONS, nightMoonPercent, storyYears, parseStoryOptions, pickStoryPicture, pictureChoices, storyPictures,
  storyNights, storyOptionsToParams,
} from '../../src/lib/objectStory';

const image = (id: string, over: Partial<ProcessedImage> = {}): ProcessedImage => ({
  id, objectId: 'M31', date: '2026-10-01', filename: `${id}.jpg`, originalName: `${id}.jpg`, title: '', notes: '',
  size: 1, mimeType: 'image/jpeg', uploadedAt: '2026-10-02T10:00:00Z', url: `/api/v1/img/${id}`, path: `M31/processed/${id}.jpg`,
  thumbUrl: null, previewUrl: `/api/v1/preview/${id}`, runId: null,
  ...over,
} as ProcessedImage);

describe('the options of an object\'s page', () => {
  it('reads defaults from a plain address, and round-trips every option', () => {
    expect(parseStoryOptions(new URLSearchParams())).toEqual(DEFAULT_STORY_OPTIONS);
    const o = { parts: ['picture', 'work'] as const, paper: 'square' as const, tone: 'dark' as const, picture: 'p2' };
    const back = parseStoryOptions(storyOptionsToParams({ ...o, parts: [...o.parts] }));
    expect(back).toEqual({ ...o, parts: ['picture', 'work'] });
  });

  it('leaves defaults out of the address and ignores what it does not know', () => {
    expect(storyOptionsToParams(DEFAULT_STORY_OPTIONS).toString()).toBe('');
    const o = parseStoryOptions(new URLSearchParams('paper=a0&tone=neon&parts=picture,secret'));
    expect(o).toEqual({ ...DEFAULT_STORY_OPTIONS, parts: ['picture'] });
  });

  it('can show no part at all', () => {
    expect(parseStoryOptions(new URLSearchParams('parts=')).parts).toEqual([]);
  });
});

describe('the picture on the page', () => {
  const older = image('a', { uploadedAt: '2026-09-01T00:00:00Z' });
  const newer = image('b', { uploadedAt: '2026-11-01T00:00:00Z' });
  const xisf = image('x', { mimeType: 'application/octet-stream', previewUrl: null, uploadedAt: '2026-12-01T00:00:00Z' });

  const stack = (date: string, n = 1) => ({ path: `M31/Stacked_${n}_${date}.jpg`, date, downloadUrl: `/api/v1/file/${date}-${n}` });
  const pick = (images: ProcessedImage[], cover: string | null, picked: string | null, stacks: ReturnType<typeof stack>[] = []) =>
    pickStoryPicture(storyPictures(images, stacks), cover, picked)?.id ?? null;

  it('takes a cover only when somebody chose it', () => {
    expect(chosenCover({ galleryImage: 'M42/first.jpg', galleryImageUserSet: false })).toBeNull();
    expect(chosenCover({ galleryImage: 'M42/best.jpg', galleryImageUserSet: true })).toBe('M42/best.jpg');
    expect(chosenCover(undefined)).toBeNull();
  });

  it('takes the stack with the most time in it when nothing is processed', () => {
    const s = (date: string, name: string) => ({ ...stack(date), path: `M42/${name}` });
    const stacks = [s('2026-12-07', 'Stacked_3_M 42_10.0s_LP_20261207-010000.jpg'), s('2026-11-23', 'Stacked_334_M 42_30.0s_LP_20261123-010000.jpg'), s('2026-09-25', 'Stacked_107_M 42_30.0s_LP_20260925-010000.jpg')];
    expect(pick([], null, null, stacks)).toBe(stacks[1].path);
  });

  it('takes the one picked, else the cover, else the newest a browser can draw', () => {
    expect(pick([older, newer], null, 'a')).toBe('a');
    expect(pick([older, newer], older.path, null)).toBe('a');
    expect(pick([older, newer, xisf], null, null)).toBe('b');
    expect(pick([older, newer], null, 'gone')).toBe('b');
    expect(pick([xisf], null, null)).toBeNull();
  });

  it('prints a telescope stack when there is nothing processed, or when it is the cover or picked', () => {
    const stacks = [stack('2026-10-03'), stack('2026-10-01')];
    expect(pick([], null, null, stacks)).toBe(stacks[0].path);
    expect(pick([older], stacks[1].path, null, stacks)).toBe(stacks[1].path);
    expect(pick([older], null, stacks[1].path, stacks)).toBe(stacks[1].path);
    expect(pick([older], null, null, stacks)).toBe('a');
  });

  it('prints the original when the browser draws it, else the server\'s rendering', () => {
    const fits = image('f', { mimeType: 'image/fits', previewUrl: '/api/v1/preview/f' });
    expect(storyPictures([newer, fits, xisf], []).map(p => [p.id, p.url])).toEqual([['b', newer.url], ['f', '/api/v1/preview/f']]);
  });

  it('lists a picture once, and tells apart two that read alike', () => {
    const marked = { path: older.path, date: '2026-10-01', downloadUrl: '/x' };
    expect(storyPictures([older], [marked])).toHaveLength(1);
    const labels = pictureChoices(storyPictures([], [stack('2026-10-03', 1), stack('2026-10-03', 2)]), when => `Stack ${when}`).map(c => c.label);
    expect(labels[1]).toBe(`${labels[0]} (2)`);
  });
});

describe('the nights on the page', () => {
  const obs = (date: string, objectId = 'M31', subFrameCount = 10): ObservationSummary => ({
    id: `${objectId}-${date}`, objectId, objectName: objectId, catalogId: objectId, type: 'Galaxy', constellation: 'Andromeda', date,
    startTime: null, endTime: null, fileCount: 1, stackedCount: 0, fitsCount: 1, subFrameCount, processedCount: 0, thumbnailUrl: '',
    ra: null, dec: null, hasNotes: false, telescopeId: 'scope-1',
  });
  const integration = {
    objectId: 'M31', totalFrames: 30, totalExposureSec: 1800, unreadableFrames: 0,
    filters: [
      { filter: 'Ha', nights: [{ date: '2026-10-02', frames: 20, exposureSec: 1200 }] },
      { filter: 'OIII', nights: [{ date: '2026-10-02', frames: 10, exposureSec: 600 }] },
    ],
  } as unknown as IntegrationBreakdown;

  it('lists this object\'s nights oldest first, each once, with its integration by filter', () => {
    const nights = storyNights([obs('2026-10-02'), obs('2026-09-01', 'M31', 5), obs('2026-10-02'), obs('2026-10-02', 'M33')], ['M31'], integration);
    expect(nights.map(n => n.date)).toEqual(['2026-09-01', '2026-10-02']);
    expect(nights[1]).toMatchObject({ frames: 30, exposureSec: 1800, filters: [{ filter: 'Ha', exposureSec: 1200 }, { filter: 'OIII', exposureSec: 600 }] });
    // A night the breakdown does not know keeps the frames the library counted.
    expect(nights[0]).toMatchObject({ frames: 5, exposureSec: 0, filters: [] });
  });
});

describe('which nights a printed page counts', () => {
  it('leaves out a night with no picture, as the object page does, and counts every night from an older server', () => {
    const night = (date: string, hasPicture?: boolean) => ({ objectId: 'M31', date, telescopeId: null, subFrameCount: 1, hasPicture }) as unknown as ObservationSummary;
    const list = [night('2026-10-02', true), night('2026-10-03', false), night('2026-10-04')];
    expect(storyNights(list, ['M31'], undefined).map(n => n.date)).toEqual(['2026-10-02', '2026-10-04']);
  });
});

describe('the Moon of a night', () => {
  it('is full around a full Moon and dark around a new Moon, with or without the imaging times', () => {
    // Full Moon 2026-10-26, new Moon 2026-11-09.
    expect(nightMoonPercent('2026-10-25', null, null)).toBeGreaterThan(90);
    expect(nightMoonPercent('2026-11-08', null, null)).toBeLessThan(10);
    expect(nightMoonPercent('2026-11-08', '2026-11-08T21:00:00Z', '2026-11-09T03:00:00Z')).toBeLessThan(10);
    // The telescope's own wall clock, as the library stores it.
    expect(nightMoonPercent('2026-11-08', '20261108-210000', '20261109-030000')).toBeLessThan(10);
    expect(nightMoonPercent('2026-11-08', '20261108-210000', '20261109-030000'))
      .toBe(nightMoonPercent('2026-11-08', new Date(2026, 10, 9, 0, 0).toISOString(), null));
  });

  it('says nothing for a date it cannot read', () => {
    expect(nightMoonPercent('someday', null, null)).toBeNull();
  });
});

describe('the nights by year', () => {
  const n = (date: string, exposureSec: number, filter: string | null, telescopeId: string | null = 's1') =>
    ({ date, telescopeId, frames: 1, exposureSec, filters: [{ filter, exposureSec }] });

  it('adds up each year oldest first, with its filters, telescopes and mean Moon and clouds', () => {
    const conditions: Record<string, { moonPercent: number | null; cloudPercent: number | null }> = {
      '2021-01-01': { moonPercent: 10, cloudPercent: 20 },
      '2021-02-01': { moonPercent: 30, cloudPercent: null },
    };
    const years = storyYears([n('2022-03-01', 600, 'Ha', 's2'), n('2021-01-01', 1200, 'Ha'), n('2021-02-01', 600, 'OIII')], d => conditions[d]);
    expect(years.map(y => y.year)).toEqual(['2021', '2022']);
    expect(years[0]).toEqual({
      year: '2021', nights: 2, exposureSec: 1800,
      filters: [{ filter: 'Ha', exposureSec: 1200 }, { filter: 'OIII', exposureSec: 600 }],
      telescopeIds: ['s1'], moonPercent: 20, cloudPercent: 20,
    });
    // No night of 2022 has its conditions read: the means are unknown, not zero.
    expect(years[1]).toMatchObject({ nights: 1, telescopeIds: ['s2'], moonPercent: null, cloudPercent: null });
  });
});
