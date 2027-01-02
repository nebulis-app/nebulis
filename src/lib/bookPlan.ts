/**
 * Which pages a book has, in what order and on which side (pages/print/BookPrint.tsx prints them, the editor shows them).
 * Pure: the pictures and the counts come in, so the order and the page numbers are tested without a browser.
 */
import type { BookDesign, BookSections } from './bookDesign';
import { lookOf } from './bookDesign';
import type { StoryPicture } from './objectStory';
import type { AstroObject } from '../types';

/**
 * One piece of the book. A plate is exactly one sheet with nothing kept clear at its edges; a flow runs over as many as
 * its content takes. An object's first piece has the object's id as its key, so a link to an object opens there.
 */
export type BookPiece = { key: string; sheet: 'plate' | 'flow'; numbered: boolean } & (
  | { kind: 'front'; page: string }
  | { kind: 'back'; page: string }
  | { kind: 'section'; group: string; count: number }
  | { kind: 'blank'; objectId?: string }
  | { kind: 'picture'; objectId: string; view: 'page' | 'whole' | 'left' | 'right'; pictureId: string; named: boolean }
  | { kind: 'grid'; objectId: string; pictureIds: string[]; named: boolean }
  | { kind: 'compare'; objectId: string }
  | { kind: 'details' | 'text'; objectId: string }
);

export interface ObjectPictures { main: StoryPicture | null; extras: StoryPicture[] }

/** Pictures to a grid page: more would print too small to enjoy. */
export const GRID_PICTURES = 4;

/** An object's pieces, in reading order. */
export function objectPieces(design: BookDesign, objectId: string, { main, extras }: ObjectPictures, hasFrame: boolean): BookPiece[] {
  const look = lookOf(design, objectId);
  const own = design.objects[objectId];
  const plain = { kind: 'details' as const, sheet: 'flow' as const, numbered: true, objectId };
  // The observing record sets a whole picture and what follows on its own running pages, as it always has.
  const pieces: Record<string, unknown>[] = [];
  if (!main || look.layout === 'details' || look.layout === 'words' || (look.layout === 'whole' && design.style === 'record')) {
    pieces.push(plain);
  } else {
    const hasText = look.story || look.facts.length > 0 || look.nights !== 'none' || look.notes || look.opening || !!own?.storyText || !!own?.openingText;
    const text = { kind: 'text', sheet: 'flow', numbered: true, objectId };
    const plate = { sheet: 'plate', numbered: false, objectId };
    const grids = (all: StoryPicture[], named: boolean) => {
      for (let i = 0; i < all.length; i += GRID_PICTURES) {
        pieces.push({ ...plate, kind: 'grid', pictureIds: all.slice(i, i + GRID_PICTURES).map(p => p.id), named: named && i === 0 });
      }
    };
    if (look.layout === 'grid') {
      grids([main, ...extras], !hasText);
      if (hasText) pieces.push(text);
    } else {
      const views = look.layout === 'spread' ? ['left', 'right'] : [look.layout];
      views.forEach((view, i) => pieces.push({ ...plate, kind: 'picture', view, pictureId: main.id, named: !hasText && i === 0 }));
      if (hasText) pieces.push(text);
      grids(extras, false);
    }
  }
  if (look.compare && hasFrame) pieces.push({ kind: 'compare', sheet: 'plate', numbered: false, objectId });
  return pieces.map((p, i) => ({ ...p, key: i === 0 ? objectId : `${objectId}~${i}` })) as BookPiece[];
}

export interface PlannedObject { id: string; group: string | null; pieces: BookPiece[] }

export interface BookContents {
  hasIntro: boolean;
  /** Any of the book's objects has a night. */
  hasNights: boolean;
  hasIndex: boolean;
}

/** The front pages that print: an empty dedication or introduction has no page. */
export function frontPages(design: BookDesign, c: BookContents): BookPiece[] {
  return design.front
    .filter(p => (p === 'dedication' ? !!design.dedication?.trim() : p === 'introduction' ? c.hasIntro : true))
    .map(p => ({ key: p === 'introduction' ? 'intro' : p, kind: 'front', page: p, sheet: 'flow', numbered: p !== 'title' && p !== 'dedication' }));
}

export function backPages(design: BookDesign, c: BookContents): BookPiece[] {
  const prints: Record<string, boolean> = {
    nights: c.hasNights, log: c.hasNights, index: c.hasIndex, author: !!design.authorText?.trim(), closing: !!design.closingText?.trim(),
  };
  return design.back
    .filter(p => prints[p] ?? true)
    .map(p => ({ key: p, kind: 'back', page: p, sheet: 'flow', numbered: p !== 'colophon' && p !== 'closing' }));
}

export interface PlacedPiece { piece: BookPiece; page: number; pages: number }

/**
 * Puts every piece on its page, the first on `first`. Even pages are on the left when the book lies open. A picture over
 * two pages starts on the left, and a full-page picture faces its text: when the page it would start on is a right-hand
 * one, a two-page picture lets the text go first if that is enough; otherwise a blank page goes before it.
 */
export function placePieces(
  design: BookDesign, front: BookPiece[], objects: PlannedObject[], back: BookPiece[], pagesOf: (key: string) => number, first: number,
): PlacedPiece[] {
  const out: PlacedPiece[] = [];
  let page = first;
  const put = (piece: BookPiece) => {
    const pages = piece.sheet === 'plate' ? 1 : Math.max(1, pagesOf(piece.key));
    out.push({ piece, page, pages });
    page += pages;
  };
  const blank = (id: string) => put({ key: `blank:${id}`, kind: 'blank', sheet: 'plate', numbered: false, objectId: id });
  front.forEach(put);
  let group: string | null = null;
  for (const o of objects) {
    if (design.sections !== 'none' && o.group !== group) {
      group = o.group;
      put({ key: `section:${group}`, kind: 'section', group: group ?? '', count: objects.filter(x => x.group === o.group).length, sheet: 'flow', numbered: false });
    }
    const [a, b] = o.pieces;
    if (page % 2 === 1 && a?.kind === 'picture' && b) {
      const text = o.pieces.find(p => p.kind === 'text');
      if (a.view === 'left' && text && pagesOf(text.key) % 2 === 1) {
        [text, ...o.pieces.filter(p => p !== text)].forEach(put);
        continue;
      }
      if (a.view === 'left' || (b.kind === 'text' && design.style === 'photo')) blank(o.id);
    }
    o.pieces.forEach(put);
  }
  back.forEach(put);
  return out;
}

/** The group an object belongs to when the book has sections: a key into the group names, or a constellation as it is. */
export function sectionOf(by: BookSections, object: Pick<AstroObject, 'type' | 'constellation'>, firstNight: string | undefined): string | null {
  if (by === 'none') return null;
  if (by === 'constellation') return object.constellation || 'other';
  if (by === 'season') {
    const month = Number(firstNight?.slice(5, 7));
    return month ? ['winter', 'spring', 'summer', 'fall'][Math.floor((month % 12) / 3)] : 'other';
  }
  const type = (object.type ?? '').toLowerCase();
  if (/galax|quasar/.test(type)) return 'galaxies';
  // "Cluster + Nebula" is photographed for its nebula.
  if (/nebul|remnant|emission|reflection|hii/.test(type)) return 'nebulae';
  if (/cluster|asterism|star cloud/.test(type)) return 'clusters';
  if (/planet|moon|sun|comet|asteroid|solar|lunar/.test(type)) return 'solar';
  return 'other';
}

/** Keeps the book's order inside each group, and the groups in the order they first come up. */
export function groupObjects<T extends { group: string | null }>(objects: T[]): T[] {
  const order = [...new Set(objects.map(o => o.group))];
  return order.flatMap(g => objects.filter(o => o.group === g));
}

/**
 * Pictures of very different shapes on one page: the division into rows that fills the most of `width` by `height`, with
 * nothing cropped. Each row's pictures share a height. `under` is the room each row keeps for its captions.
 */
export function gridRows(aspects: number[], width: number, height: number, gap: number, under = 0): { items: number[]; height: number }[] {
  const n = aspects.length;
  let best: { area: number; rows: { items: number[]; height: number }[] } = { area: -1, rows: [] };
  for (let cut = 0; cut < 1 << Math.max(0, n - 1); cut++) {
    const lines: number[][] = [[]];
    for (let i = 0; i < n; i++) {
      lines[lines.length - 1].push(i);
      if (i < n - 1 && cut & (1 << i)) lines.push([]);
    }
    const full = lines.map(l => (width - gap * (l.length - 1)) / l.reduce((s, i) => s + aspects[i], 0));
    const room = height - gap * (lines.length - 1) - under * lines.length;
    if (room <= 0) continue;
    const scale = Math.min(1, room / full.reduce((s, h) => s + h, 0));
    const rows = lines.map((items, r) => ({ items, height: full[r] * scale }));
    const area = rows.reduce((s, r) => s + r.height * r.height * r.items.reduce((w, i) => w + aspects[i], 0), 0);
    if (area > best.area) best = { area, rows };
  }
  return best.rows;
}

export type BookIssue =
  | { kind: 'title' } | { kind: 'noPicture'; names: string[] } | { kind: 'longText'; names: string[] }
  | { kind: 'fewPages'; pages: number } | { kind: 'oddPages'; pages: number } | { kind: 'bleed' };

/** Fewest pages photo-book printers usually bind in a hard cover. */
export const BOOK_FEWEST_PAGES = 20;

/** What to look at before the book goes to a printer. Soft pictures are found apart, as they are measured on the page. */
export function bookIssues({ design, title, defaultTitle, placed, nameOf, bleedMm, printedPages, dark = false }: {
  design: BookDesign; title: string; defaultTitle: string; placed: PlacedPiece[]; nameOf: (id: string) => string; bleedMm: number; printedPages: number; dark?: boolean;
}): BookIssue[] {
  const out: BookIssue[] = [];
  if (!title.trim() || title.trim() === defaultTitle) out.push({ kind: 'title' });
  const without = placed.filter(p => p.piece.kind === 'details' && !['details', 'words'].includes(lookOf(design, p.piece.objectId).layout)
    && !(design.style === 'record' && lookOf(design, p.piece.objectId).layout === 'whole'));
  if (without.length) out.push({ kind: 'noPicture', names: without.map(p => nameOf((p.piece as { objectId: string }).objectId)) });
  // A page of text beside a picture is one page; a list of nights is expected to run on.
  const long = placed.filter(p => p.piece.kind === 'text' && p.pages > 1 && !['list'].includes(lookOf(design, p.piece.objectId).nights) && !lookOf(design, p.piece.objectId).notes);
  if (long.length) out.push({ kind: 'longText', names: long.map(p => nameOf((p.piece as { objectId: string }).objectId)) });
  if (printedPages > 0 && printedPages < BOOK_FEWEST_PAGES) out.push({ kind: 'fewPages', pages: printedPages });
  if (printedPages % 2 === 1) out.push({ kind: 'oddPages', pages: printedPages });
  // A dark book prints its page background to the trim edge, so it needs a bleed even without a full-page picture.
  const fullPage = placed.some(p => p.piece.kind === 'picture' && p.piece.view !== 'whole');
  if (bleedMm === 0 && (fullPage || (dark && placed.length > 0))) out.push({ kind: 'bleed' });
  return out;
}
