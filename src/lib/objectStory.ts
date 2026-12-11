import SunCalc from 'suncalc';
import type { ProcessedImage } from '../types';
import type { ObservationSummary } from './api/observations';
import type { IntegrationBreakdown } from './api/library';
import { nightIntegration } from './printReport';
import { dateFromKey } from './nightWindow';
import { formatDate } from './formatLocale';

/** A night as printed: "12 Mar 2025". */
export const nightLabel = (night: string) => formatDate(dateFromKey(night), { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * An object's story on paper (pages/print/ObjectStory.tsx): its picture large, what the catalog says about it, and the
 * nights spent on it. The first chapter of a book of objects. Nothing here reads where it was shot: no site, no
 * coordinates of the observer, no file names.
 */

export type StoryPart = 'picture' | 'about' | 'work' | 'conditions' | 'notes';
export const STORY_PARTS: readonly StoryPart[] = ['picture', 'about', 'work', 'conditions', 'notes'];

export type PaperId = 'a4' | 'a5' | 'letter' | 'square';
export interface Paper {
  id: PaperId;
  /** The CSS `@page` size. */
  css: string;
  widthMm: number;
  heightMm: number;
}
export const PAPERS: readonly Paper[] = [
  { id: 'a4', css: 'A4', widthMm: 210, heightMm: 297 },
  { id: 'a5', css: 'A5', widthMm: 148, heightMm: 210 },
  { id: 'letter', css: 'letter', widthMm: 215.9, heightMm: 279.4 },
  { id: 'square', css: '210mm 210mm', widthMm: 210, heightMm: 210 },
];

export type StoryTone = 'light' | 'dark';

export interface StoryOptions {
  parts: StoryPart[];
  paper: PaperId;
  tone: StoryTone;
  /** A processed image's id; null takes the object's cover, else its newest picture. */
  picture: string | null;
}

export const DEFAULT_STORY_OPTIONS: StoryOptions = { parts: [...STORY_PARTS], paper: 'a4', tone: 'light', picture: null };

/** The options from the page's address, so a link (and later a book) prints the same page. Unknown values fall back. */
export function parseStoryOptions(params: URLSearchParams): StoryOptions {
  const paper = PAPERS.find(p => p.id === params.get('paper'))?.id ?? DEFAULT_STORY_OPTIONS.paper;
  const tone: StoryTone = params.get('tone') === 'dark' ? 'dark' : 'light';
  const raw = params.get('parts');
  const parts = raw === null
    ? [...STORY_PARTS]
    : STORY_PARTS.filter(p => raw.split(',').includes(p));
  return { parts, paper, tone, picture: params.get('picture') || null };
}

/** The address form of the options; a default is left out so the plain link stays short. */
export function storyOptionsToParams(o: StoryOptions): URLSearchParams {
  const params = new URLSearchParams();
  if (o.paper !== DEFAULT_STORY_OPTIONS.paper) params.set('paper', o.paper);
  if (o.tone !== DEFAULT_STORY_OPTIONS.tone) params.set('tone', o.tone);
  if (o.parts.length !== STORY_PARTS.length) params.set('parts', STORY_PARTS.filter(p => o.parts.includes(p)).join(','));
  if (o.picture) params.set('picture', o.picture);
  return params;
}

const BROWSER_IMAGE = /^image\/(jpeg|png|webp|gif|avif)$/i;

/** Pictures a browser can put on paper: the original when it can draw it, else the server's 2048 px rendering. */
export function printableImages(images: ProcessedImage[]): ProcessedImage[] {
  return images.filter(i => BROWSER_IMAGE.test(i.mimeType) || !!i.previewUrl);
}

export function printableUrl(image: ProcessedImage): string {
  return BROWSER_IMAGE.test(image.mimeType) ? image.url : (image.previewUrl ?? image.url);
}

/** The picture to print: the one picked, else the object's cover when it is one of its pictures, else the newest. */
export function pickStoryPicture(images: ProcessedImage[], cover: string | null | undefined, picked: string | null): ProcessedImage | null {
  const usable = printableImages(images);
  if (picked) {
    const chosen = usable.find(i => i.id === picked);
    if (chosen) return chosen;
  }
  const asCover = cover ? usable.find(i => i.path === cover) : undefined;
  if (asCover) return asCover;
  return [...usable].sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))[0] ?? null;
}

export interface StoryNight {
  date: string;
  telescopeId: string | null;
  frames: number;
  exposureSec: number;
  filters: { filter: string | null; exposureSec: number }[];
}

/** The object's nights, oldest first, with what each brought by filter (the object page's own breakdown). */
export function storyNights(observations: ObservationSummary[], objectId: string, integration: IntegrationBreakdown | undefined): StoryNight[] {
  const byDate = new Map<string, ObservationSummary>();
  for (const o of observations) {
    if (o.objectId === objectId && !byDate.has(o.date)) byDate.set(o.date, o);
  }
  return [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(o => {
      const perFilter = nightIntegration(integration, o.date);
      return {
        date: o.date,
        telescopeId: o.telescopeId,
        frames: perFilter.reduce((s, f) => s + f.frames, 0) || o.subFrameCount,
        exposureSec: perFilter.reduce((s, f) => s + f.exposureSec, 0),
        filters: perFilter.map(f => ({ filter: f.filter, exposureSec: f.exposureSec })),
      };
    });
}

/** A session's start or end in ms: the telescope's own `YYYYMMDD-HHMMSS` wall clock (read as local time), or ISO. */
function stampTime(stamp: string | null): number {
  if (!stamp) return NaN;
  const m = stamp.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
  return Date.parse(stamp);
}

/**
 * How much of the Moon was lit during a night, in percent: at the middle of the imaging when its times are known,
 * else at local midnight after the night's date. The Moon's phase is the same everywhere, so no site is needed.
 */
export function nightMoonPercent(date: string, startTime: string | null, endTime: string | null): number | null {
  const start = stampTime(startTime);
  const end = stampTime(endTime);
  let at: Date;
  if (Number.isFinite(start) && Number.isFinite(end)) at = new Date((start + end) / 2);
  else if (Number.isFinite(start)) at = new Date(start);
  else {
    const day = dateFromKey(date);
    if (Number.isNaN(day.getTime())) return null;
    at = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, 0, 0);
  }
  return Math.round(SunCalc.getMoonIllumination(at).fraction * 100);
}

/** Past this many nights the page lists them by year, so a long-followed object still fits on a page or two. */
export const NIGHTS_LISTED_ONE_BY_ONE = 12;

export interface NightConditions {
  moonPercent: number | null;
  cloudPercent: number | null;
}

export interface StoryYear {
  year: string;
  nights: number;
  exposureSec: number;
  filters: { filter: string | null; exposureSec: number }[];
  telescopeIds: (string | null)[];
  /** Mean over the nights that have one; null when none has. */
  moonPercent: number | null;
  cloudPercent: number | null;
}

const mean = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null;
};

/** The nights added up by year, oldest first: integration by filter, telescopes, and the mean Moon and clouds. */
export function storyYears(nights: StoryNight[], conditions: (date: string) => NightConditions | undefined): StoryYear[] {
  const years = new Map<string, StoryNight[]>();
  for (const n of nights) {
    const y = n.date.slice(0, 4);
    years.set(y, [...(years.get(y) ?? []), n]);
  }
  return [...years.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([year, ns]) => {
    const filters = new Map<string | null, number>();
    for (const n of ns) for (const f of n.filters) filters.set(f.filter, (filters.get(f.filter) ?? 0) + f.exposureSec);
    return {
      year,
      nights: ns.length,
      exposureSec: ns.reduce((s, n) => s + n.exposureSec, 0),
      // One order for every year: by name, no filter last.
      filters: [...filters.entries()]
        .map(([filter, exposureSec]) => ({ filter, exposureSec }))
        .sort((a, b) => (a.filter === null ? 1 : b.filter === null ? -1 : a.filter.localeCompare(b.filter))),
      telescopeIds: [...new Set(ns.map(n => n.telescopeId))],
      moonPercent: mean(ns.map(n => conditions(n.date)?.moonPercent ?? null)),
      cloudPercent: mean(ns.map(n => conditions(n.date)?.cloudPercent ?? null)),
    };
  });
}
