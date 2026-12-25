/** What the pages of a book are called, how wide their margins are, and what a look asks a chapter to show. */
import { BOOK_FACTS, type BookDesign, type BookLook } from '../../../lib/bookDesign';
import type { Paper, StoryPart } from '../../../lib/objectStory';

/** Side margin of the running pages, in mm. Wide leaves room for the binding on either side. */
export const sideMm = (paper: Paper, margins: BookDesign['margins']) => (margins === 'wide' ? Math.round(paper.widthMm * 0.1) : 14);

/** The look's choices as the one-object page names them. */
export function partsOf(look: BookLook): StoryPart[] {
  const about = BOOK_FACTS.slice(0, 7), work = BOOK_FACTS.slice(7);
  return [
    ...(look.layout === 'words' ? [] : ['picture' as const]),
    ...(look.story || look.facts.some(f => about.includes(f)) ? ['about' as const] : []),
    ...(look.nights !== 'none' || look.facts.some(f => work.includes(f)) ? ['work' as const] : []),
    ...(look.moon || look.weather ? ['conditions' as const] : []),
    ...(look.notes ? ['notes' as const] : []),
  ];
}

const GROUPS = ['galaxies', 'nebulae', 'clusters', 'solar', 'other', 'winter', 'spring', 'summer', 'fall'];

/** A section's name: as written for this book, else the group's own (a constellation is its own name). */
export function sectionTitle(design: BookDesign, group: string, t: (key: string) => string): string {
  return design.sectionTitles?.[group]?.trim() || (GROUPS.includes(group) ? t(`books.groups.${group}`) : group);
}

/** What a page before or after the objects is called in the contents, and in the editor. */
export function pageName(page: string, t: (key: string) => string): string {
  const key = { title: 'books.pages.title', introduction: 'books.introduction', contents: 'books.contents', log: 'books.log', index: 'books.index', colophon: 'books.ends.about' }[page];
  return t(key ?? `books.pageNames.${page}`);
}
