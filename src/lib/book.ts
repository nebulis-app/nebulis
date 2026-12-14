/**
 * The book of objects (pages/print/BookPrint.tsx): which objects, in which order, how many pages each part takes, and
 * the closing index. Pure, so the pagination that the contents rely on is tested without a browser.
 */
import type { AstroObject } from '../types';
import type { ObservationSummary } from './api/observations';
import type { BookIndex, BookOrder } from './api/books';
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
