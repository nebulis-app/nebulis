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
  /** A processed image's id; null takes the one pickStoryPicture chooses. */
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
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** One picture a page can print: a processed picture, or a telescope's own stack. */
export interface StoryPicture {
  /** The processed image's id, or the stack's library path. */
  id: string;
  path: string;
  url: string;
  kind: 'processed' | 'stack';
  /** The observing night, when the picture belongs to one. */
  date: string | null;
  /** When a processed picture was added; null for a stack. */
  addedAt: string | null;
  /** Seconds in the stack, when the telescope's file name says; 0 otherwise. */
  stackedSec?: number;
  /** The longest side of the server's rendering it prints from, when that is not the file itself. */
  renderedPx?: number;
}

/** The longest side of the server's resized copy of a picture the browser cannot draw (its `previewUrl`). */
export const RENDERED_PICTURE_PX = 2048;
/** The same for a FITS or 32-bit TIFF file, which the server draws at full size for print (server/lib/fitsThumbnail.ts `print`). */
export const PRINT_RENDER_PX = 4096;

/** The rendering a page prints: the full-size one of a FITS or 32-bit TIFF file, whose screen preview is far too small for paper. */
export function printRendering(previewUrl: string): string {
  return /\/(?:fits|tiff)-thumbnail\?/.test(previewUrl) ? previewUrl.replace(/([?&]size=)preview\b/, '$1print') : previewUrl;
}

/** `Stacked_149_NGC 2244_30.0s_LP_…jpg` holds 149 frames of 30 seconds. */
function stackedSeconds(path: string): number {
  const m = /Stacked_(\d+)_.*?_(\d+(?:\.\d+)?)s_/.exec(path.slice(path.lastIndexOf('/') + 1));
  return m ? Number(m[1]) * Number(m[2]) : 0;
}

/**
 * An object's printable pictures: processed pictures, newest first, then telescope stacks in the server's order (newest
 * night first). A processed picture the browser cannot draw is printed from the server's rendering, or left out.
 */
export function storyPictures(processed: ProcessedImage[], stacks: { path: string; date: string; downloadUrl: string }[]): StoryPicture[] {
  const made = [...processed]
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
    .flatMap((i): StoryPicture[] => {
      const drawn = BROWSER_IMAGE.test(i.mimeType);
      const url = drawn ? i.url : i.previewUrl && printRendering(i.previewUrl);
      if (!url) return [];
      const picture: StoryPicture = { id: i.id, path: i.path, url, kind: 'processed', date: i.date && DATE_KEY.test(i.date) ? i.date : null, addedAt: i.uploadedAt };
      return [drawn ? picture : { ...picture, renderedPx: url === i.previewUrl ? RENDERED_PICTURE_PX : PRINT_RENDER_PX }];
    });
  // A processed picture marked from a stack keeps the stack's path: list it once.
  const taken = new Set(made.map(p => p.path));
  const stacked = stacks
    .filter(s => !taken.has(s.path))
    .map((s): StoryPicture => ({ id: s.path, path: s.path, url: s.downloadUrl, kind: 'stack', date: DATE_KEY.test(s.date) ? s.date : null, addedAt: null, stackedSec: stackedSeconds(s.path) }));
  return [...made, ...stacked];
}

/** The cover somebody chose for an object. One the server filled in itself is only the first night's stack, so it does not count. */
export const chosenCover = (object: { galleryImage?: string | null; galleryImageUserSet?: boolean } | null | undefined): string | null =>
  (object?.galleryImageUserSet ? object.galleryImage : null) ?? null;

/**
 * The picture to print: the one picked, else the object's chosen cover when it is one of these, else the newest processed
 * picture, else the stack with the most time in it (the newest of equals).
 */
export function pickStoryPicture(pictures: StoryPicture[], cover: string | null | undefined, picked: string | null): StoryPicture | null {
  return (
    (picked ? pictures.find(p => p.id === picked) ?? pictures.find(p => p.path === picked) : undefined)
    ?? (cover ? pictures.find(p => p.path === cover) : undefined)
    ?? pictures.find(p => p.kind === 'processed')
    ?? pictures.reduce<StoryPicture | null>((best, p) => (best && (best.stackedSec ?? 0) >= (p.stackedSec ?? 0) ? best : p), null)
  );
}

/** A picker's entries: the night (or the day added), marked when it is a telescope stack, numbered when two read alike. */
export function pictureChoices(pictures: StoryPicture[], stackLabel: (when: string) => string): { id: string; label: string }[] {
  const seen = new Map<string, number>();
  return pictures.map(p => {
    const when = p.date ? nightLabel(p.date) : p.addedAt ? formatDate(new Date(p.addedAt), { day: 'numeric', month: 'short', year: 'numeric' }) : p.path.slice(p.path.lastIndexOf('/') + 1);
    const base = p.kind === 'stack' ? stackLabel(when) : when;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { id: p.id, label: n > 1 ? `${base} (${n})` : base };
  });
}

export interface StoryNight {
  /** The folder the night is stored in: the object, or its mosaic. */
  objectId: string;
  date: string;
  telescopeId: string | null;
  frames: number;
  exposureSec: number;
  filters: { filter: string | null; exposureSec: number }[];
}

/** The nights of an object and its mosaics (`ids`, lib/variantFamily.ts; the object first), oldest first, with what each brought by filter (the object page's own breakdown). */
export function storyNights(observations: ObservationSummary[], ids: readonly string[], integration: IntegrationBreakdown | undefined): StoryNight[] {
  const byDate = new Map<string, ObservationSummary>();
  for (const id of ids) {
    // A night with no picture left is not counted, here as on the object page. (An older server sends no flag.)
    for (const o of observations) if (o.objectId === id && o.hasPicture !== false && !byDate.has(o.date)) byDate.set(o.date, o);
  }
  return [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(o => {
      const perFilter = nightIntegration(integration, o.date);
      return {
        objectId: o.objectId,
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

/**
 * A filter as a reader knows it: a telescope writes "IRCUT" and "LP" in its files. Any other name prints as it is.
 */
export function filterLabel(filter: string | null, t: (key: string) => string): string {
  if (!filter) return t('observations:objectStory.noFilter');
  const plain = { ircut: 'irCut', lp: 'lightPollution' }[filter.toLowerCase().replace(/[^a-z]/g, '')];
  return plain ? t(`observations:objectStory.filterNames.${plain}`) : filter;
}

/** Past this many nights the page lists them by year, so a long-followed object still fits on a page or two. */
export const NIGHTS_LISTED_ONE_BY_ONE = 12;

/** Whether that many nights are listed one by one or added up by year. */
export const nightRows = (nights: number): 'nights' | 'years' => (nights > NIGHTS_LISTED_ONE_BY_ONE ? 'years' : 'nights');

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
