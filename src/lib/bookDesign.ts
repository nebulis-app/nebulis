/**
 * How a book looks: its style, what every object's pages show, what one object's pages do differently, the cover, and the
 * pages before and after the objects. The lists are the server's (server/lib/bookDesign.ts, held equal by a test); the
 * styles' starting values and the way a page takes its settings live here.
 */
import type { Book } from './api/books';
import type { StoryPart } from './objectStory';

export const BOOK_STYLES = ['photo', 'record', 'album'] as const;
export type BookStyle = (typeof BOOK_STYLES)[number];
export const BOOK_OBJECT_LAYOUTS = ['page', 'whole', 'spread', 'grid', 'details', 'words'] as const;
export type BookObjectLayout = (typeof BOOK_OBJECT_LAYOUTS)[number];
export const BOOK_NIGHTS = ['none', 'summary', 'list', 'chart'] as const;
export type BookNights = (typeof BOOK_NIGHTS)[number];
export const BOOK_FACTS = [
  'type', 'constellation', 'magnitude', 'size', 'distance', 'position', 'names', 'integration', 'frames', 'dates', 'telescopes', 'filters',
] as const;
export type BookFact = (typeof BOOK_FACTS)[number];
export const BOOK_FRONT_PAGES = ['title', 'dedication', 'introduction', 'contents'] as const;
export type BookFrontPage = (typeof BOOK_FRONT_PAGES)[number];
export const BOOK_BACK_PAGES = ['nights', 'log', 'index', 'equipment', 'author', 'closing', 'colophon'] as const;
export type BookBackPage = (typeof BOOK_BACK_PAGES)[number];
export const BOOK_COVER_TITLES = ['below', 'top', 'center', 'bottom'] as const;
export type BookCoverTitle = (typeof BOOK_COVER_TITLES)[number];
export const BOOK_CONTENTS = ['list', 'pictures', 'picturesPlain'] as const;
export const BOOK_SECTIONS = ['none', 'type', 'season', 'constellation'] as const;
export type BookSections = (typeof BOOK_SECTIONS)[number];
export const BOOK_MARGINS = ['normal', 'wide'] as const;
export const BOOK_BLEEDS_MM = [0, 3, 5] as const;
export type BookBleed = (typeof BOOK_BLEEDS_MM)[number];
export const BOOK_PRINT_PARTS = ['all', 'cover', 'inside', 'wrap'] as const;
export type BookPrintPart = (typeof BOOK_PRINT_PARTS)[number];
export const BOOK_BINDINGS = ['perfect', 'saddle', 'hardcover'] as const;
export type BookBinding = (typeof BOOK_BINDINGS)[number];
export interface BookProduction {
  bleedMm: BookBleed;
  marks: boolean;
  even: boolean;
  part: BookPrintPart;
  spineMm: number | null;
  binding: BookBinding;
}
export const DEFAULT_PRODUCTION: BookProduction = { bleedMm: 0, marks: false, even: false, part: 'all', spineMm: null, binding: 'perfect' };
export const productionOf = (design: BookDesign): BookProduction => design.production ?? DEFAULT_PRODUCTION;

/** What an object's pages show. */
export interface BookLook {
  layout: BookObjectLayout;
  /** Pictures of the object, the main one included; 0 for all. */
  pictures: number;
  arrange: 'stacked' | 'mosaic';
  captions: boolean;
  /** One single frame beside the finished picture. */
  compare: boolean;
  /** The large line under the name. */
  opening: boolean;
  story: boolean;
  facts: BookFact[];
  nights: BookNights;
  moon: boolean;
  weather: boolean;
  notes: boolean;
}

export type BookTurn = 0 | 90 | 180 | 270;
/** Which part of a picture shows, in percent of it as shown, and how it is turned (degrees clockwise). */
export interface BookFrame { x: number; y: number; zoom: number; turn: BookTurn }
export const WHOLE_FRAME: BookFrame = { x: 50, y: 50, zoom: 1, turn: 0 };

export interface BookObjectDesign extends Partial<BookLook> {
  name?: string | null;
  openingText?: string | null;
  storyText?: string | null;
  /** By picture (a processed image's id or a stack's library path). */
  frames?: Record<string, BookFrame>;
  captionTexts?: Record<string, string>;
}

export interface BookDesign {
  style: BookStyle;
  /** On a dark book, each object's pages take their color from its picture's sky. */
  tint: boolean;
  margins: (typeof BOOK_MARGINS)[number];
  look: BookLook;
  coverTitle: BookCoverTitle;
  coverFrame?: BookFrame | null;
  coverAuthor?: string | null;
  front: BookFrontPage[];
  back: BookBackPage[];
  contents: (typeof BOOK_CONTENTS)[number];
  dedication?: string | null;
  authorText?: string | null;
  closingText?: string | null;
  backText?: string | null;
  spineText?: string | null;
  sections: BookSections;
  sectionTitles?: Record<string, string>;
  /** How the book is prepared for a print run. Kept optional for books saved before it existed. */
  production?: BookProduction;
  /** By object id: only what differs from `look`. */
  objects: Record<string, BookObjectDesign>;
}

type StyleValues = Pick<BookDesign, 'style' | 'tint' | 'margins' | 'look' | 'coverTitle' | 'front' | 'back' | 'contents'>;

/** What each style starts from. Everything here can be changed afterwards. */
const STYLES: Record<BookStyle, StyleValues> = {
  photo: {
    style: 'photo', tint: true, margins: 'wide', coverTitle: 'bottom',
    front: ['title', 'dedication', 'introduction', 'contents'], back: ['nights', 'author', 'closing', 'colophon'], contents: 'pictures',
    look: {
      layout: 'page', pictures: 1, arrange: 'mosaic', captions: true, compare: false, opening: true, story: true,
      facts: ['distance', 'constellation', 'integration', 'dates', 'telescopes'], nights: 'none', moon: false, weather: false, notes: false,
    },
  },
  record: {
    style: 'record', tint: false, margins: 'normal', coverTitle: 'below',
    front: ['title', 'dedication', 'contents', 'introduction'], back: ['index', 'equipment', 'author', 'closing', 'colophon'], contents: 'list',
    look: {
      layout: 'details', pictures: 1, arrange: 'mosaic', captions: true, compare: false, opening: false, story: true,
      facts: [...BOOK_FACTS], nights: 'list', moon: true, weather: true, notes: true,
    },
  },
  album: {
    style: 'album', tint: false, margins: 'normal', coverTitle: 'below',
    front: ['title', 'dedication', 'introduction'], back: ['author', 'closing', 'colophon'], contents: 'list',
    look: {
      layout: 'grid', pictures: 4, arrange: 'mosaic', captions: true, compare: false, opening: false, story: false,
      facts: [], nights: 'none', moon: false, weather: false, notes: false,
    },
  },
};

/** The paper color that goes with a style. */
export const styleTone = (style: BookStyle): 'light' | 'dark' => (style === 'photo' ? 'dark' : 'light');

export const newDesign = (style: BookStyle): BookDesign => ({
  ...structuredClone(STYLES[style]),
  sections: 'none',
  production: { ...DEFAULT_PRODUCTION, bleedMm: style === 'photo' ? 3 : 0 },
  objects: {},
});

/** The same book in another style: words, crops, pictures and sections stay, the choices a style sets start over. */
export function withStyle(design: BookDesign, style: BookStyle): BookDesign {
  return { ...design, ...structuredClone(STYLES[style]) };
}

const ABOUT_FACTS: BookFact[] = ['type', 'constellation', 'magnitude', 'size', 'distance', 'position', 'names'];
const WORK_FACTS: BookFact[] = ['integration', 'frames', 'dates', 'telescopes', 'filters'];

/** What a book saved before designs prints, as a design: the observing record it always was. */
export function designOf(book: Pick<Book, 'design' | 'parts' | 'picturesPerObject' | 'pictureLayout' | 'chapterLayout'>): BookDesign {
  if (book.design) return book.design;
  const has = (p: StoryPart) => book.parts.includes(p);
  const base = newDesign('record');
  return {
    ...base,
    front: ['title', 'contents', 'introduction'],
    back: ['index', 'colophon'],
    look: {
      ...base.look,
      layout: !has('picture') ? 'words' : (book.chapterLayout ?? 'detailed') === 'picture' ? 'whole' : 'details',
      pictures: has('picture') ? book.picturesPerObject ?? 1 : 1,
      arrange: book.pictureLayout ?? 'stacked',
      story: has('about'),
      facts: [...(has('about') ? ABOUT_FACTS : []), ...(has('work') ? WORK_FACTS : [])],
      nights: has('work') ? 'list' : 'none',
      moon: has('conditions'),
      weather: has('conditions'),
      notes: has('notes'),
    },
  };
}

/** What one object's pages show: the book's choices with that object's own over them. */
export function lookOf(design: BookDesign, objectId: string): BookLook {
  const own = design.objects[objectId];
  if (!own) return design.look;
  const look = { ...design.look } as Record<string, unknown>;
  for (const key of Object.keys(design.look) as (keyof BookLook)[]) if (own[key] !== undefined) look[key] = own[key];
  return look as unknown as BookLook;
}

/** Changes one object's own settings. An `undefined` value goes back to the book's; an object with none left is dropped. */
export function withObject(design: BookDesign, objectId: string, patch: BookObjectDesign): BookDesign {
  const own = Object.fromEntries(
    Object.entries({ ...design.objects[objectId], ...patch })
      .filter(([, v]) => v !== undefined && v !== null && !(typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0)),
  ) as BookObjectDesign;
  const objects = { ...design.objects, [objectId]: own };
  if (Object.keys(own).length === 0) delete objects[objectId];
  return { ...design, objects };
}

/** Whether an object's pages differ from the book in any way. */
export const isChanged = (design: BookDesign, objectId: string) => !!design.objects[objectId];

export const frameOf = (design: BookDesign, objectId: string, pictureId: string): BookFrame =>
  design.objects[objectId]?.frames?.[pictureId] ?? WHOLE_FRAME;

export const isWholeFrame = (f: BookFrame) => f.x === 50 && f.y === 50 && f.zoom === 1 && f.turn === 0;

/** Moves an entry of an ordered page list one place. */
export function moved<T>(list: T[], at: number, by: -1 | 1): T[] {
  const next = [...list];
  if (at < 0 || at + by < 0 || at + by >= next.length) return next;
  [next[at], next[at + by]] = [next[at + by], next[at]];
  return next;
}

/** How long the light traveled, for the opening line: the year it set out when that is a year anyone counts, else the years on the way. */
export type LightAge = { kind: 'year'; year: number } | { kind: 'years'; years: number } | { kind: 'millions'; millions: number };

export function lightAge(distanceLy: number | null | undefined, thisYear: number): LightAge | null {
  if (!distanceLy || !Number.isFinite(distanceLy) || distanceLy < 4) return null;
  // The distances behind this are rounded themselves, so no result is given closer than they are.
  if (distanceLy >= 1e6) return { kind: 'millions', millions: Number((distanceLy / 1e6).toPrecision(2)) };
  if (thisYear - distanceLy >= 100) {
    const step = distanceLy < 100 ? 1 : 10;
    return { kind: 'year', year: Math.round((thisYear - distanceLy) / step) * step };
  }
  return { kind: 'years', years: Number(distanceLy.toPrecision(2)) };
}

/** Whether a page has anything to set besides being in the book: words of its own, or how it is laid out. */
export const hasPageFields = (page: BookFrontPage | BookBackPage) =>
  ['contents', 'index', 'dedication', 'introduction', 'author', 'closing'].includes(page);
