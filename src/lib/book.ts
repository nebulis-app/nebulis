/**
 * The book of objects (pages/print/BookPrint.tsx): which objects, in which order, how many pages each part takes, and
 * the closing index. Pure, so the pagination that the contents rely on is tested without a browser.
 */
import type { Album, SharedAlbumImage } from './api/shares';
import type { AstroObject } from '../types';
import type { ObservationSummary } from './api/observations';
import { BOOK_ORDERS, type BookIndex, type BookOrder } from './api/books';
import {
  BOOK_BLEEDS_MM, BOOK_PRINT_PARTS, type BookCoverTitle, type BookFrame, type BookObjectLayout,
  type BookBleed, type BookPrintPart,
} from './bookDesign';
import { pickStoryPicture, type Paper, type StoryPicture } from './objectStory';

/** The printed page's own margins, in mm: the page number sits in the bottom one. */
export const BOOK_MARGIN_MM = { top: 14, bottom: 16, side: 14 } as const;

/** CSS pixels per millimetre (96 px to the inch), the same on screen and in print. */
export const PX_PER_MM = 96 / 25.4;

/** Height left for content on one page, in mm. */
export function bookPageAreaMm(paper: Paper): number {
  return paper.heightMm - BOOK_MARGIN_MM.top - BOOK_MARGIN_MM.bottom;
}

/**
 * How much taller text is counted than it measures on screen, in case a browser wraps printed text a little longer
 * than on screen. Chrome lays a part out the same on screen and on paper (checked against its own PDF on 2026-12-19),
 * so this is kept small: each part is given exactly the pages counted (see BookPrint), and text counted too tall
 * leaves a blank page. Pictures are drawn at a size in mm and never grow, so they get none.
 */
export const BOOK_TEXT_GROWTH = 0.02;

/** Room kept under a chapter's opening picture for its name and caption, in mm (two lines of name, with text growth). */
export const BOOK_OPENER_CAPTION_MM = 40;

/**
 * How a chapter is set in a book (components/print/StoryChapter.tsx `inBook`). Picture first: the picture as large as
 * the page allows, under it the name and caption, so a tall picture is held by the page's height and a wide one by its
 * width, and the details follow wherever room is left. Detailed: the name, then a picture up to 60% of the page.
 */
export function chapterInBook(paper: Paper, layout: 'picture' | 'detailed'): { pictureMaxMm: number; pictureFirst: boolean } {
  const area = bookPageAreaMm(paper);
  return layout === 'picture'
    ? { pictureMaxMm: Math.round(area - BOOK_OPENER_CAPTION_MM), pictureFirst: true }
    : { pictureMaxMm: Math.round(area * 0.6), pictureFirst: false };
}

/** Large type is set for a Letter page and shrinks with a narrower one. */
export const bookScale = (widthMm: number) => Math.min(1, Math.max(0.62, widthMm / 215.9));

/** The height of one page's printed area, in CSS pixels. */
export function bookPageHeightPx(paper: Paper): number {
  return bookPageAreaMm(paper) * PX_PER_MM;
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
export function orderBookObjects<T extends Pick<AstroObject, 'id' | 'catalogId' | 'constellation' | 'distanceLy'>>(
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
    distance: (a, b) => (a.distanceLy || Infinity) - (b.distanceLy || Infinity) || 0,
  };
  return [...picked].sort((a, b) => cmp[order](a, b) || tie(a, b));
}

/**
 * Where a piece of content that must not be split sits, in px from the top of its part. `fixed` for a picture, whose
 * printed size is its size on screen.
 */
export interface KeepBlock { top: number; bottom: number; fixed?: boolean }

/**
 * How many pages a part takes when printed: its content flows from page to page, but a block that must stay whole (a
 * picture, a row, a heading with what follows it) moves to the next page rather than being cut. This mirrors what the
 * browser does with `break-inside: avoid`, so the contents can give each chapter's page before printing.
 */
export function paginate(blocks: KeepBlock[], totalHeight: number, pageHeight: number, textGrowth = 0): number {
  return pageBreaks(blocks, totalHeight, pageHeight, textGrowth).length + 1;
}

/**
 * Where each page after the first starts, in px from the top of the part as it lies on screen (before any block is
 * pushed down): the top of a block that moved to the next page, or the page's height further on for plain flowing text.
 * With `textGrowth`, everything but the `fixed` blocks is counted that much taller (see BOOK_TEXT_GROWTH).
 */
export function pageBreaks(blocks: KeepBlock[], totalHeight: number, pageHeight: number, textGrowth = 0): number[] {
  if (pageHeight <= 0) return [];
  if (textGrowth > 0) {
    const fixed = blocks.filter(b => b.fixed);
    // Where a point on screen lands once the text above it has grown: pictures above it count at their own height.
    const grow = (y: number) => y + textGrowth * (y - fixed.reduce((n, b) => n + Math.min(Math.max(y - b.top, 0), b.bottom - b.top), 0));
    // And back: grow only ever moves a point down and keeps the order, so halving finds it.
    const shrink = (g: number) => {
      let lo = 0, hi = g;
      for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (grow(mid) < g) lo = mid; else hi = mid; }
      return hi;
    };
    const grown = blocks.map(b => ({ top: grow(b.top), bottom: grow(b.bottom) }));
    return pageBreaks(grown, grow(totalHeight), pageHeight).map(y => {
      const block = grown.findIndex(b => Math.abs(b.top - y) < 0.01);
      return block >= 0 ? blocks[block].top : shrink(y);
    });
  }
  let pageTop = 0;
  const breaks: number[] = [];
  // `shift` is how far the blocks moved down so far: a block pushed to the next page pushes all that follows.
  let shift = 0;
  // A block taller than a page is cut anyway, like any text.
  const advanceTo = (y: number) => {
    while (y - pageTop > pageHeight + 0.5) {
      pageTop += pageHeight;
      breaks.push(pageTop - shift);
    }
  };
  for (const b of [...blocks].sort((x, y) => x.top - y.top)) {
    const top = b.top + shift;
    const bottom = b.bottom + shift;
    advanceTo(top);
    if (bottom - pageTop > pageHeight + 0.5 && bottom - top <= pageHeight) {
      const nextPage = pageTop + pageHeight;
      breaks.push(b.top);
      shift += nextPage - top;
      pageTop = nextPage;
    } else {
      advanceTo(bottom);
    }
  }
  advanceTo(totalHeight + shift);
  return breaks;
}

/** What the title page and the closing page say about the whole book. */
export interface BookFacts {
  objects: number;
  /** Nights imaged, counting a night once however many of the book's objects it went to. */
  nights: number;
  /** The first and last of those nights (YYYY-MM-DD), null with none. */
  first: string | null;
  last: string | null;
  /** The telescopes used on them, most nights first. */
  telescopeIds: string[];
}

/** The book's objects, the nights spent on them and the telescopes used, from the observations list. */
export function bookFacts(objectIds: string[], observations: { objectId: string; date: string; telescopeId: string | null }[]): BookFacts {
  const inBook = new Set(objectIds);
  const dates = new Set<string>();
  const scopeNights = new Map<string, Set<string>>();
  for (const o of observations) {
    if (!inBook.has(o.objectId)) continue;
    dates.add(o.date);
    if (o.telescopeId) {
      if (!scopeNights.has(o.telescopeId)) scopeNights.set(o.telescopeId, new Set());
      scopeNights.get(o.telescopeId)!.add(o.date);
    }
  }
  const sorted = [...dates].sort();
  return {
    objects: objectIds.length,
    nights: sorted.length,
    first: sorted[0] ?? null,
    last: sorted[sorted.length - 1] ?? null,
    telescopeIds: [...scopeNights].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0])).map(([id]) => id),
  };
}

/** The first page of each part, given how many pages each takes and the page the first one starts on. */
/** One printed page: the part it belongs to, which of that part's pages it is (from 0), and its number in the book. */
export interface BookSheet { key: string; k: number; page: number }

/**
 * Every printed page in order, numbered as printed: the cover is page 1 (when it prints), the first inside part starts
 * at `first`, and each part takes the pages counted for it.
 */
export function bookSheets(parts: { key: string; pages: number }[], first: number, withCover: boolean): BookSheet[] {
  const starts = startPages(parts.map(p => p.pages), first);
  return [
    ...(withCover ? [{ key: 'cover', k: 0, page: 1 }] : []),
    ...parts.flatMap((p, i) => Array.from({ length: Math.max(1, p.pages) }, (_, k) => ({ key: p.key, k, page: starts[i] + k }))),
  ];
}

/**
 * The two pages that face each other when the printed book lies open at `page`: an even page on the left, the odd one
 * after it on the right. The cover, page 1, is a right-hand page with nothing beside it (page 0).
 */
export function spreadOf(page: number): [left: number, right: number] {
  const left = page - (page % 2);
  return [left, left + 1];
}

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
export { BOOK_BLEEDS_MM, BOOK_PRINT_PARTS };
export type { BookBleed, BookPrintPart };
/**
 * What one print run holds: the whole book, the cover alone, the inside pages alone (a cover printed apart), or the
 * cover for binding: back, spine and front on one sheet, as a book printer wraps it round the pages.
 */
export interface PrintShop {
  bleedMm: BookBleed;
  /** Crop marks in a white band around each sheet, outside the bleed. */
  marks: boolean;
  /** A blank page at the end when the count is odd (most bound books need an even count). */
  even: boolean;
  part: BookPrintPart;
  /** The spine's width for the cover for binding, in mm, as the printer gives it; null for the estimate. */
  spineMm: number | null;
}

export const DEFAULT_PRINT_SHOP: PrintShop = { bleedMm: 0, marks: false, even: false, part: 'all', spineMm: null };

/** The widest spine accepted, in mm: thicker than any photo book a printer binds. */
export const BOOK_MAX_SPINE_MM = 80;

export function parsePrintShop(params: URLSearchParams, defaults: PrintShop = DEFAULT_PRINT_SHOP): PrintShop {
  const rawBleed = params.get('bleed');
  const bleed = rawBleed === null ? defaults.bleedMm : Number(rawBleed);
  const rawPart = params.get('part');
  return {
    bleedMm: (BOOK_BLEEDS_MM as readonly number[]).includes(bleed) ? (bleed as BookBleed) : defaults.bleedMm,
    marks: params.has('marks') ? params.get('marks') === '1' : defaults.marks,
    even: params.has('even') ? params.get('even') === '1' : defaults.even,
    part: rawPart === null ? defaults.part : (BOOK_PRINT_PARTS as readonly string[]).includes(rawPart) ? (rawPart as BookPrintPart) : defaults.part,
    spineMm: params.has('spine') ? spineParam(params.get('spine')) : defaults.spineMm,
  };
}

function spineParam(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const mm = Number(raw);
  return Number.isFinite(mm) && mm >= 0 && mm <= BOOK_MAX_SPINE_MM ? Math.round(mm * 10) / 10 : null;
}

/** The options as address parameters; values equal to `defaults` are left out. */
export function printShopToParams(o: PrintShop, defaults: PrintShop = DEFAULT_PRINT_SHOP): URLSearchParams {
  const p = new URLSearchParams();
  if (o.bleedMm !== defaults.bleedMm) p.set('bleed', String(o.bleedMm));
  if (o.marks !== defaults.marks) p.set('marks', o.marks ? '1' : '0');
  if (o.even !== defaults.even) p.set('even', o.even ? '1' : '0');
  if (o.part !== defaults.part) p.set('part', o.part);
  if (o.spineMm !== defaults.spineMm) p.set('spine', o.spineMm === null ? '' : String(o.spineMm));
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

/** Thickness of one leaf (two pages), in mm, for the spine's estimate: about that of 100 g/m² paper. */
export const BOOK_LEAF_MM = 0.1;

/** Narrowest spine that takes its title, in mm: printers leave a thinner one blank. */
export const BOOK_SPINE_TEXT_MM = 6;

/** The spine's width for `pages` inside pages, in mm, to one decimal: a guess until the printer gives its own. */
export function estimateSpineMm(pages: number): number {
  return Math.round(Math.ceil(Math.max(0, pages) / 2) * BOOK_LEAF_MM * 10) / 10;
}

/** The sheet of the cover for binding: back, spine and front side by side, with the bleed and marks around them. */
export function wrapSheetOf(paper: Paper, shop: PrintShop, spineMm: number): Sheet {
  const one = sheetOf(paper, shop);
  return { ...one, width: 2 * paper.widthMm + spineMm + 2 * one.edge };
}

/** Blank pages to add at the end so the count is even, when asked. */
export function blankPagesToAdd(pages: number, even: boolean): number {
  return even && pages % 2 === 1 ? 1 : 0;
}

/**
 * The resolution a picture prints at, in dots per inch: its pixels over the size it takes on paper. A picture cropped to
 * fill its box (the cover) is limited by the side it fills.
 */
export function printedDpi(naturalWidth: number, naturalHeight: number, widthMm: number, heightMm: number): number {
  if (widthMm <= 0 || heightMm <= 0) return Infinity;
  return Math.round(Math.min(naturalWidth / (widthMm / 25.4), naturalHeight / (heightMm / 25.4)));
}

/**
 * Under this, the editor warns that a picture may look soft in print. A photo book is usually expected around 200 dpi
 * or more at the placed size; most Seestar frames print around 200 dpi on an A4 page, so 200 catches the ones that
 * fall below that while not flagging every full-page picture.
 */
export const BOOK_SOFT_DPI = 200;

/** The cover's picture box: the paper's full width and 72% of its height, the picture cropped to fill it (BookPrint). */
export function coverPictureDpi(px: { width: number; height: number }, paper: Paper): number {
  return printedDpi(px.width, px.height, paper.widthMm, paper.heightMm * 0.72);
}

/**
 * The resolution a chapter's main picture prints at. It is fitted whole inside the text width and the height
 * chapterInBook allows, so the side that fills its box sets it. Picture first never draws a picture larger than its
 * own pixels at 96 to the inch (components/print/StoryChapter.tsx), so it prints at 96 dpi or more.
 */
export function chapterPictureDpi(px: { width: number; height: number }, paper: Paper, layout: 'picture' | 'detailed'): number {
  const { pictureMaxMm, pictureFirst } = chapterInBook(paper, layout);
  const widthMm = paper.widthMm - 2 * BOOK_MARGIN_MM.side;
  const dpi = Math.round(Math.max(px.width / (widthMm / 25.4), px.height / (pictureMaxMm / 25.4)));
  return pictureFirst ? Math.max(dpi, 96) : dpi;
}

/**
 * The dots per inch an object's main picture prints at in its layout, cropped as asked; null where it is not judged
 * (a grid's pictures are small, a page of words has none).
 */
export function layoutDpi(px: { width: number; height: number }, paper: Paper, layout: BookObjectLayout, frame: BookFrame): number | null {
  const shown = turnedSize(px, frame);
  switch (layout) {
    case 'grid': case 'words': return null;
    case 'page': return Math.round(printedDpi(shown.width, shown.height, paper.widthMm, paper.heightMm) / frame.zoom);
    case 'spread': return Math.round(printedDpi(shown.width, shown.height, 2 * paper.widthMm, paper.heightMm) / frame.zoom);
    default: return Math.round(chapterPictureDpi(shown, paper, layout === 'whole' ? 'picture' : 'detailed') / frame.zoom);
  }
}

/** The same for the front cover: the picture fills the page, or its top when the title stands below it. */
export function coverDpi(px: { width: number; height: number }, paper: Paper, title: BookCoverTitle, frame: BookFrame): number {
  const shown = turnedSize(px, frame);
  return Math.round((title === 'below' ? coverPictureDpi(shown, paper) : printedDpi(shown.width, shown.height, paper.widthMm, paper.heightMm)) / frame.zoom);
}

const turnedSize = (px: { width: number; height: number }, frame: BookFrame) => (frame.turn % 180 ? { width: px.height, height: px.width } : px);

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

/** A telescope stack shorter than this share of the longest one is left out of a chapter's extra pictures. */
const SHORT_STACK_SHARE = 0.1;

/**
 * The pictures fit to stand beside the main one when none were chosen by hand: without the telescope stacks far shorter
 * than the object's longest (a single test exposure). A stack of unknown length is kept.
 */
export function withoutShortStacks<T extends { stackedSec?: number }>(pictures: T[]): T[] {
  const longest = Math.max(0, ...pictures.map(p => p.stackedSec ?? 0));
  return pictures.filter(p => !p.stackedSec || p.stackedSec >= longest * SHORT_STACK_SHARE);
}

/** Of several telescope stacks from one night only the longest: the shorter ones are the same picture on its way there. */
export function oneStackPerNight<T extends { kind: string; date: string | null; stackedSec?: number }>(pictures: T[]): T[] {
  const best = new Map<string, T>();
  for (const p of pictures) {
    if (p.kind !== 'stack' || !p.date) continue;
    const seen = best.get(p.date);
    if (!seen || (p.stackedSec ?? 0) > (seen.stackedSec ?? 0)) best.set(p.date, p);
  }
  return pictures.filter(p => p.kind !== 'stack' || !p.date || best.get(p.date) === p);
}

/** The pictures of an object a book prints: the main one, and the others in order (ids or library paths in `chosen`). */
export function chapterPictures(
  pictures: StoryPicture[], cover: string | null, picked: string | null, perObject: number, chosen?: string[],
): { main: StoryPicture | null; extras: StoryPicture[] } {
  const main = pickStoryPicture(pictures, cover, picked);
  const byId = new Map(pictures.map(p => [p.id, p]));
  const ids = chosen?.flatMap(id => (byId.has(id) ? [id] : pictures.find(p => p.path === id)?.id ?? []));
  const all = ids ? pictures : oneStackPerNight(withoutShortStacks(pictures));
  return { main, extras: chapterExtras(all.map(p => p.id), main?.id ?? null, ids, perObject).map(id => byId.get(id)!) };
}

/**
 * What a mosaic row aims for: the sum of its pictures' width-to-height ratios. Pictures side by side that fill the page
 * are as tall as the page is wide over that sum, so 2.4 gives rows about 76 mm tall on a 182 mm wide page.
 */
export const MOSAIC_ROW_ASPECT = 2.4;

/**
 * Splits pictures, in order, into mosaic rows, so that each row's ratios add up to about `target`: a row of those
 * pictures side by side, scaled to fill the page's width, is then about the same height as every other. Nothing is
 * cropped and nothing is left in a bar. The last row may fall short of the target; it still fills the page's width,
 * unless that would make it taller than the book allows for a picture.
 * Returns the indexes of `ratios`, row by row.
 */
export function mosaicRows(ratios: number[], target = MOSAIC_ROW_ASPECT): number[][] {
  const n = ratios.length;
  if (n === 0) return [];
  const prefix = [0];
  for (const r of ratios) prefix.push(prefix[prefix.length - 1] + r);
  // best[j]: the least cost of laying out the first j pictures; from[j]: where the row ending at j starts.
  const best = [0, ...Array<number>(n).fill(Infinity)];
  const from = Array<number>(n + 1).fill(0);
  for (let j = 1; j <= n; j++) {
    for (let i = 0; i < j; i++) {
      const sum = prefix[j] - prefix[i];
      const last = j === n;
      // A short last row is only mildly worse than a full one; a row that runs long squeezes its pictures small.
      const miss = sum - target;
      const cost = best[i] + (last && miss < 0 ? 0.25 * miss * miss : miss * miss);
      if (cost < best[j]) { best[j] = cost; from[j] = i; }
    }
  }
  const rows: number[][] = [];
  for (let j = n; j > 0; j = from[j]) rows.unshift(Array.from({ length: j - from[j] }, (_, k) => from[j] + k));
  return rows;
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
