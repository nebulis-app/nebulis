import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StoryChapter } from '../print/StoryChapter';
import { BookColophon, BookTitlePage } from '../print/BookEnds';
import type { Book } from '../../lib/api/books';
import { PX_PER_MM, bookIndex, chapterInBook, paragraphs, type BookFacts } from '../../lib/book';
import type { Paper } from '../../lib/objectStory';
import type { AstroObject } from '../../types';
import { PREVIEW_LOOK } from './previewFrame';

interface Props {
  /** 'title', 'contents', 'intro', 'index', 'colophon', or the id of an object in the book. */
  part: string;
  paper: Paper;
  book: Pick<Book, 'title' | 'subtitle' | 'tone' | 'introduction' | 'index' | 'parts' | 'objectImageIds' | 'picturesPerObject' | 'objectPictureIds' | 'pictureLayout' | 'chapterLayout'>;
  /** The chapters in the order they print. */
  chapters: Pick<AstroObject, 'id' | 'name' | 'catalogId' | 'constellation'>[];
  /** What the page is called, for a screen reader. */
  label: string;
  /** For the title page and the closing page: the whole book's figures, and the names of its telescopes. */
  facts: BookFacts;
  telescopes: string[];
}

/** A contents or index line: the name and the catalog number. The page number is only known to the print view. */
function Line({ name, detail }: { name: string; detail: string | null }) {
  return (
    <li className="break-inside-avoid">
      {name}
      {detail && <span className="text-[var(--paper-quiet)]"> {detail}</span>}
    </li>
  );
}

/**
 * One inside page of the book as the print view draws it (pages/print/BookPrint.tsx): the same colors, margins and type,
 * laid out at the paper's real size and scaled down to the column. A chapter shows its first page only; how many pages
 * a part takes, and so the page numbers, are only known once the print view has laid the book out.
 */
export function BookPagePreview({ part, paper, book, chapters, label, facts, telescopes }: Props) {
  const { t } = useTranslation('catalogs');
  const frame = useRef<HTMLDivElement>(null);
  const pageWidth = paper.widthMm * PX_PER_MM;
  const pageHeight = paper.heightMm * PX_PER_MM;
  const [scale, setScale] = useState(0.4);
  const [today] = useState(() => new Date());
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const fit = () => setScale(el.clientWidth / pageWidth);
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pageWidth]);

  const heading = (text: string) => <h2 className="mb-4 text-[18pt] font-bold">{text}</h2>;
  let content: ReactNode = null;
  if (part === 'title') {
    content = <BookTitlePage title={book.title} subtitle={book.subtitle} facts={facts} />;
  } else if (part === 'colophon') {
    content = <BookColophon facts={facts} telescopes={telescopes} printedOn={today} />;
  } else if (part === 'contents') {
    content = (
      <>
        {heading(t('books.contents'))}
        <ol className="space-y-1.5">
          {paragraphs(book.introduction).length > 0 && <Line name={t('books.introduction')} detail={null} />}
          {chapters.map(c => <Line key={c.id} name={c.name} detail={c.catalogId !== c.name ? c.catalogId : null} />)}
          {book.index !== 'none' && <Line name={t('books.index')} detail={null} />}
        </ol>
      </>
    );
  } else if (part === 'intro') {
    content = (
      <>
        {heading(t('books.introduction'))}
        {paragraphs(book.introduction).map((p, i) => <p key={i} className="mb-3 whitespace-pre-line">{p}</p>)}
      </>
    );
  } else if (part === 'index') {
    const groups = bookIndex(chapters.map(c => ({ id: c.id, name: c.name, catalogId: c.catalogId, constellation: c.constellation || null, page: 0 })), book.index);
    content = (
      <>
        {heading(t('books.index'))}
        {groups.map(g => (
          <div key={g.key || '-'} className="mb-3">
            <h3 className="mb-1 text-[9pt] font-semibold uppercase tracking-wide text-[var(--paper-quiet)]">{g.key || t('books.indexOther')}</h3>
            <ol className="space-y-0.5 text-[9.5pt]">
              {g.entries.map(e => <Line key={e.id} name={e.name} detail={e.catalogId !== e.name ? e.catalogId : null} />)}
            </ol>
          </div>
        ))}
      </>
    );
  } else {
    content = (
      <StoryChapter
        objectId={part}
        parts={book.parts}
        picture={book.objectImageIds?.[part] ?? null}
        more={{ perObject: book.picturesPerObject ?? 1, chosen: book.objectPictureIds?.[part], layout: book.pictureLayout }}
        inBook={chapterInBook(paper, book.chapterLayout ?? 'detailed')}
      />
    );
  }

  return (
    <div
      ref={frame}
      role="img"
      aria-label={label}
      data-tone={book.tone}
      style={{ aspectRatio: `${paper.widthMm} / ${paper.heightMm}` } as CSSProperties}
      className={PREVIEW_LOOK}
    >
      {/* aria-hidden: the label above says what the page is; its small print is not for a screen reader to read through. */}
      <div
        aria-hidden="true"
        className="absolute left-0 top-0 box-border overflow-hidden px-[14mm] pt-[14mm] text-[10.5pt] leading-snug"
        style={{ width: pageWidth, height: pageHeight, transform: `scale(${scale})`, transformOrigin: 'top left', '--paper-h': `${paper.heightMm}mm` } as CSSProperties}
      >
        {content}
      </div>
    </div>
  );
}
