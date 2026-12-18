/**
 * The book of objects (pages/print/BookPrint.tsx): which objects, in which order, how many pages each part takes, and
 * the closing index. Pure, so the pagination that the contents rely on is tested without a browser.
 */
import type { Album, SharedAlbumImage } from './api/shares';
import type { AstroObject } from '../types';
import type { ObservationSummary } from './api/observations';
import { BOOK_ORDERS, type BookIndex, type BookOrder } from './api/books';
import type { Paper } from './objectStory';

/** The printed page's own margins, in mm: the page number sits in the bottom one. */
export const BOOK_MARGIN_MM = { top: 14, bottom: 16, side: 14 } as const;

/** CSS pixels per millimetre (96 px to the inch), the same on screen and in print. */
export const PX_PER_MM = 96 / 25.4;

/** Height left for content on one page, in mm. */
export function bookPageAreaMm(paper: Paper): number {
  return paper.heightMm - BOOK_MARGIN_MM.top - BOOK_MARGIN_MM.bottom;
}

/**
 * Share of each page kept free when counting pages on screen. Printed text wraps a little differently from the
 * screen's (a date range that fits on one line on screen takes two on paper), so a page filled to the last pixel on
 * screen can spill over on paper. Each part is then given exactly the pages counted (see BookPrint), so a page counted
 * with room to spare is never one short.
 */
export const BOOK_PAGE_SLACK = 0.08;

/** Height counted as usable on one page, in CSS pixels: the page area less the slack. */
export function bookPageHeightPx(paper: Paper): number {
  return bookPageAreaMm(paper) * (1 - BOOK_PAGE_SLACK) * PX_PER_MM;
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** The first night of each object, from the observations list. */
export function firstNights(observations: Pick<ObservationSummary, 'objectId' | 'date'>[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const o of observations) {
    const seen = out.get(o.objectId);
    if (!seen || o.date < seen) out.set(o.objectId, o.date);
  }
  return out;
}

/**
 * The book's objects, in print order. Ids no longer in the library (an object deleted since) are left out. Ties, and
 * objects without what the order needs, keep the order chosen by hand.
 */
export function orderBookObjects<T extends Pick<AstroObject, 'id' | 'catalogId' | 'constellation'>>(
  ids: string[], objects: T[], order: BookOrder, first: Map<string, string>,
): T[] {
  const byId = new Map(objects.map(o => [o.id, o]));
  const picked = ids.map(id => byId.get(id)).filter((o): o is T => !!o);
  if (order === 'manual') return picked;
  const hand = new Map(ids.map((id, i) => [id, i]));
  const tie = (a: T, b: T) => (hand.get(a.id) ?? 0) - (hand.get(b.id) ?? 0);
  const last = (v: string | undefined | null) => (v ? 0 : 1);
  const cmp: Record<Exclude<BookOrder, 'manual'>, (a: T, b: T) => number> = {
    catalog: (a, b) => natural(a.catalogId, b.catalogId),
    date: (a, b) => {
      const da = first.get(a.id), db = first.get(b.id);
      return last(da) - last(db) || (da && db ? da.localeCompare(db) : 0);
    },
    constellation: (a, b) =>
      last(a.constellation) - last(b.constellation)
      || (a.constellation ?? '').localeCompare(b.constellation ?? '')
      || natural(a.catalogId, b.catalogId),
  };
  return [...picked].sort((a, b) => cmp[order](a, b) || tie(a, b));
}

/** Where a piece of content that must not be split sits, in px from the top of its part. */
export interface KeepBlock { top: number; bottom: number }

/**
 * How many pages a part takes when printed: its content flows from page to page, but a block that must stay whole (a
 * picture, a row, a heading with what follows it) moves to the next page rather than being cut. This mirrors what the
 * browser does with `break-inside: avoid`, so the contents can give each chapter's page before printing.
 */
export function paginate(blocks: KeepBlock[], totalHeight: number, pageHeight: number): number {
  if (pageHeight <= 0) return 1;
  let pageTop = 0;
  let pages = 1;
  // A block taller than a page is cut anyway, like any text.
  const advanceTo = (y: number) => {
    while (y - pageTop > pageHeight + 0.5) {
      pageTop += pageHeight;
      pages += 1;
    }
  };
  // `shift` is how far the blocks moved down so far: a block pushed to the next page pushes all that follows.
  let shift = 0;
  for (const b of [...blocks].sort((x, y) => x.top - y.top)) {
    const top = b.top + shift;
    const bottom = b.bottom + shift;
    advanceTo(top);
    if (bottom - pageTop > pageHeight + 0.5 && bottom - top <= pageHeight) {
      const nextPage = pageTop + pageHeight;
      shift += nextPage - top;
      pageTop = nextPage;
      pages += 1;
    } else {
      advanceTo(bottom);
    }
  }
  advanceTo(totalHeight + shift);
  return pages;
}

/** The first page of each part, given how many pages each takes and the page the first one starts on. */
export function startPages(sizes: number[], first: number): number[] {
  const out: number[] = [];
  let page = first;
  for (const n of sizes) {
    out.push(page);
    page += Math.max(1, n);
  }
  return out;
}

/** The catalog a designation belongs to, for the index: "M 31" → "M", "NGC7000" → "NGC", "Sh2-155" → "Sh2". */
export function catalogPrefix(catalogId: string): string {
  const m = /^\s*(Sh\s?2|[A-Za-z]+)/i.exec(catalogId);
  return m ? m[1].replace(/\s/g, '') : '';
}

export interface IndexEntry { id: string; name: string; catalogId: string; constellation: string | null; page: number }
export interface IndexGroup { key: string; entries: IndexEntry[] }

/** The closing index: groups sorted by name with the unnamed group last, entries in catalog order. */
export function bookIndex(entries: IndexEntry[], by: BookIndex): IndexGroup[] {
  if (by === 'none') return [];
  const groups = new Map<string, IndexEntry[]>();
  for (const e of entries) {
    const key = by === 'constellation' ? (e.constellation ?? '') : catalogPrefix(e.catalogId);
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return [...groups]
    .sort(([a], [b]) => (a ? 0 : 1) - (b ? 0 : 1) || natural(a, b))
    .map(([key, list]) => ({ key, entries: [...list].sort((a, b) => natural(a.catalogId, b.catalogId)) }));
}

/** The introduction as paragraphs: a blank line starts a new one. */
export function paragraphs(text: string | null): string[] {
  return (text ?? '').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
}

/** The years with at least one night, newest first. */
export function nightYears(observations: Pick<ObservationSummary, 'date'>[]): string[] {
  return [...new Set(observations.map(o => o.date.slice(0, 4)).filter(y => /^\d{4}$/.test(y)))].sort().reverse();
}

/** The objects with a night in the given year, oldest night first. */
export function objectsOfYear(observations: Pick<ObservationSummary, 'objectId' | 'date'>[], year: string): string[] {
  const out: string[] = [];
  for (const o of [...observations].sort((a, b) => a.date.localeCompare(b.date))) {
    if (o.date.startsWith(year) && !out.includes(o.objectId)) out.push(o.objectId);
  }
  return out;
}

/** Adds ids at the end, skipping those already in the book. */
export function appendIds(current: string[], more: string[]): string[] {
  const seen = new Set(current);
  return [...current, ...more.filter(id => !seen.has(id) && (seen.add(id), true))];
}

/** Bleed a print shop may ask for, in mm: none, 3 (most photo-book services) or 5. */
export const BOOK_BLEEDS_MM = [0, 3, 5] as const;
export type BookBleed = (typeof BOOK_BLEEDS_MM)[number];
/** What one print run holds: the whole book, the cover alone, or the inside pages alone (a cover printed apart). */
export const BOOK_PRINT_PARTS = ['all', 'cover', 'inside'] as const;
export type BookPrintPart = (typeof BOOK_PRINT_PARTS)[number];

/** How a book is printed for a print shop. Lives in the address, like the one-object page's options. */
export interface PrintShop {
  bleedMm: BookBleed;
  /** Crop marks in a white band around each sheet, outside the bleed. */
  marks: boolean;
  /** A blank page at the end when the count is odd (most bound books need an even count). */
  even: boolean;
  part: BookPrintPart;
}

export const DEFAULT_PRINT_SHOP: PrintShop = { bleedMm: 0, marks: false, even: false, part: 'all' };

export function parsePrintShop(params: URLSearchParams): PrintShop {
  const bleed = Number(params.get('bleed'));
  const part = params.get('part');
  return {
    bleedMm: (BOOK_BLEEDS_MM as readonly number[]).includes(bleed) ? (bleed as BookBleed) : 0,
    marks: params.get('marks') === '1',
    even: params.get('even') === '1',
    part: (BOOK_PRINT_PARTS as readonly string[]).includes(part ?? '') ? (part as BookPrintPart) : 'all',
  };
}

/** The options as address parameters; the defaults are left out. */
export function printShopToParams(o: PrintShop): URLSearchParams {
  const p = new URLSearchParams();
  if (o.bleedMm) p.set('bleed', String(o.bleedMm));
  if (o.marks) p.set('marks', '1');
  if (o.even) p.set('even', '1');
  if (o.part !== 'all') p.set('part', o.part);
  return p;
}

/** Room outside the bleed for the crop marks, in mm. */
export const BOOK_SLUG_MM = 10;

/** One printed sheet, in mm: the page as trimmed, plus the bleed, plus the band for the marks. */
export interface Sheet {
  bleed: number;
  slug: number;
  /** From the sheet's edge to the trimmed page's edge: slug + bleed. */
  edge: number;
  width: number;
  height: number;
}

export function sheetOf(paper: Paper, shop: PrintShop): Sheet {
  const slug = shop.marks ? BOOK_SLUG_MM : 0;
  const edge = slug + shop.bleedMm;
  return { bleed: shop.bleedMm, slug, edge, width: paper.widthMm + 2 * edge, height: paper.heightMm + 2 * edge };
}

/** Blank pages to add at the end so the count is even, when asked. */
export function blankPagesToAdd(pages: number, even: boolean): number {
  return even && pages % 2 === 1 ? 1 : 0;
}

/** Resolution a print shop asks for. */
export const PRINT_DPI = 300;

/**
 * The resolution a picture prints at, in dots per inch: its pixels over the size it takes on paper. A picture cropped to
 * fill its box (the cover) is limited by the side it fills.
 */
export function printedDpi(naturalWidth: number, naturalHeight: number, widthMm: number, heightMm: number): number {
  if (widthMm <= 0 || heightMm <= 0) return Infinity;
  return Math.round(Math.min(naturalWidth / (widthMm / 25.4), naturalHeight / (heightMm / 25.4)));
}

/** Where the saved books are listed. */
export const BOOKS_HREF = '/library/albums?show=books';

/** What a new book can start with, from wherever it is started (a catalog board, an object, later a series). */
export interface BookStart {
  title?: string;
  subtitle?: string;
  /** Library object ids, in the order given. */
  objectIds: string[];
  order?: BookOrder;
  coverObjectId?: string;
  coverImageId?: string;
  /** The album the book is made from. */
  albumId?: string;
  /** Object id to the picture its chapter prints. */
  objectImageIds?: Record<string, string>;
  /** Object id to the pictures its chapter may print. Not in the address, which would grow too long: it travels as history state. */
  objectPictureIds?: Record<string, string[]>;
  picturesPerObject?: number;
}

/**
 * The pictures a chapter prints under its main one: from those chosen for the object (all of them when none are), in
 * that order, as many as `perObject` leaves room for. `perObject` counts the main picture; 0 is no limit.
 */
export function chapterExtras(all: string[], main: string | null, chosen: string[] | undefined, perObject: number): string[] {
  if (perObject === 1) return [];
  const rest = (chosen ? chosen.filter(id => all.includes(id)) : all).filter(id => id !== main);
  return perObject === 0 ? rest : rest.slice(0, perObject - 1);
}

/** The picture lists an album hands to the book editor, read back from history state. */
export function bookStartState(state: unknown): Pick<BookStart, 'objectPictureIds' | 'picturesPerObject'> {
  if (!state || typeof state !== 'object') return {};
  const { objectPictureIds, picturesPerObject } = state as Record<string, unknown>;
  if (!objectPictureIds || typeof objectPictureIds !== 'object' || typeof picturesPerObject !== 'number') return {};
  return { objectPictureIds: objectPictureIds as Record<string, string[]>, picturesPerObject };
}

/**
 * A new book from an album: its objects in album order, each with its first picture there. A book names a telescope
 * stack by its library path, an album by an id of its own, so the path is what carries over.
 */
export function bookStartFromAlbum(album: Album): BookStart {
  const records = new Map((album.images ?? []).map(image => [image.id, image]));
  const pictures = album.imageIds.flatMap(id => records.get(id) ?? []);
  const inBook = (picture: SharedAlbumImage) => (picture.kind === 'stacked' ? picture.path : picture.id);
  const objectImageIds: Record<string, string> = {};
  const objectPictureIds: Record<string, string[]> = {};
  for (const picture of pictures) {
    objectImageIds[picture.objectId] ??= inBook(picture);
    (objectPictureIds[picture.objectId] ??= []).push(inBook(picture));
  }
  const cover = pictures.find(p => p.id === album.coverImageId) ?? pictures[0];
  return {
    albumId: album.id,
    title: album.title.trim() || undefined,
    objectIds: Object.keys(objectImageIds),
    ...(pictures.length ? { objectImageIds, objectPictureIds, picturesPerObject: 0 } : {}),
    ...(cover ? { coverObjectId: cover.objectId, coverImageId: inBook(cover) } : {}),
  };
}

/** The editor's address for a new book that starts with these choices. Objects are repeated parameters, so an id may hold any character. */
export function newBookHref(start: BookStart): string {
  const p = new URLSearchParams();
  if (start.title) p.set('title', start.title);
  if (start.subtitle) p.set('subtitle', start.subtitle);
  if (start.order && start.order !== 'manual') p.set('order', start.order);
  if (start.coverObjectId) p.set('cover', start.coverObjectId);
  if (start.coverImageId) p.set('coverPicture', start.coverImageId);
  if (start.albumId) p.set('album', start.albumId);
  for (const id of start.objectIds) p.append('object', id);
  for (const pair of Object.entries(start.objectImageIds ?? {})) p.append('picture', JSON.stringify(pair));
  const q = p.toString();
  return `/library/books/new${q ? `?${q}` : ''}`;
}

/** Reads what newBookHref wrote. Repeats are dropped; a cover that is not among the objects is ignored. */
export function parseBookStart(params: URLSearchParams): BookStart {
  const objectIds = appendIds([], params.getAll('object').filter(Boolean));
  const order = params.get('order') as BookOrder | null;
  const cover = params.get('cover');
  const coverObjectId = cover && objectIds.includes(cover) ? cover : undefined;
  const pictures = params.getAll('picture').flatMap((raw): [string, string][] => {
    try {
      const pair: unknown = JSON.parse(raw);
      if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string' && objectIds.includes(pair[0])) return [[pair[0], pair[1]]];
    } catch { /* not a pair: left out */ }
    return [];
  });
  return {
    title: params.get('title')?.trim() || undefined,
    subtitle: params.get('subtitle')?.trim() || undefined,
    objectIds,
    order: order && BOOK_ORDERS.includes(order) ? order : undefined,
    coverObjectId,
    coverImageId: (coverObjectId && params.get('coverPicture')) || undefined,
    albumId: params.get('album') || undefined,
    objectImageIds: pictures.length ? Object.fromEntries(pictures) : undefined,
  };
}

/** The library objects a catalog board counts as imaged, in catalog order: not those only seen in another's frame. */
export function imagedOfCatalog(objects: { isImaged: boolean; libraryObjectId: string | null; imagedVia: unknown[] | null }[]): string[] {
  return appendIds([], objects.filter(o => o.isImaged && o.libraryObjectId && !o.imagedVia).map(o => o.libraryObjectId!));
}
