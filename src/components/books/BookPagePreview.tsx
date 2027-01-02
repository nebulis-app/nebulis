import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { smallPicture, type BookContent, type BookDraft } from '../../hooks/useBookContent';
import type { StoryPicture } from '../../lib/objectStory';
import { PX_PER_MM, bookScale } from '../../lib/book';
import type { BookPiece } from '../../lib/bookPlan';
import { BookCover } from '../print/book/BookCover';
import { BookPageContent } from '../print/book/BookPages';
import { sideMm } from '../print/book/pageNames';
import { PREVIEW_LOOK } from './previewFrame';

/** The same book with pictures the size of the preview: the print renderings are 4096 pixels and take seconds to make. */
function drawnSmall(content: BookContent): BookContent {
  const small = (p: StoryPicture): StoryPicture => ({ ...p, url: smallPicture(p, 1200) });
  return {
    ...content,
    coverPicture: content.coverPicture && small(content.coverPicture),
    pictures: new Map([...content.pictures].map(([id, p]) => [id, { main: p.main && small(p.main), extras: p.extras.map(small) }])),
    singleFrames: new Map([...content.singleFrames].map(([id, f]) => [id, { ...f, url: f.url.replace(/([?&]size=)print\b/, '$1preview') }])),
  };
}

/**
 * One page of the book as the print view draws it (pages/print/BookPrint.tsx): the same content, colors, margins and
 * type, laid out at the paper's real size and scaled down to the column. A part that runs over shows its first page
 * only; how many pages it takes, and so the page numbers, are only known once the print view has laid the book out.
 */
export function BookPagePreview({ piece, book, content: full, title, label, guides = false, pageOf = null }: {
  /** Null for the cover. */
  piece: BookPiece | null;
  book: BookDraft;
  content: BookContent;
  title: string;
  /** What the page is called, for a screen reader. */
  label: string;
  /** Faint safe-area and, on a spread, gutter guides over the page (never printed). */
  guides?: boolean;
  /** The page each part starts on, when the preview can number them (omitted where pages are not counted). */
  pageOf?: ((key: string) => number) | null;
}) {
  const content = useMemo(() => drawnSmall(full), [full]);
  const { paper, design } = content;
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
  if (!design) return null;
  const tint = content.tint(piece && 'objectId' in piece ? piece.objectId : undefined);
  const plate = !piece || piece.sheet === 'plate';

  return (
    <div
      ref={frame}
      role="img"
      aria-label={label}
      data-tone={book.tone}
      style={{ aspectRatio: `${paper.widthMm} / ${paper.heightMm}`, ...(tint ? { '--paper-bg': tint } : {}) } as CSSProperties}
      className={PREVIEW_LOOK}
    >
      {/* aria-hidden: the label above says what the page is; its small print is not for a screen reader to read through. */}
      <div
        aria-hidden="true"
        data-book-style={design.style}
        className={`absolute left-0 top-0 box-border overflow-hidden text-[10.5pt] leading-snug ${plate ? 'flex flex-col' : 'px-[var(--book-side)] pt-[14mm]'}`}
        style={{
          width: pageWidth, height: pageHeight, transform: `scale(${scale})`, transformOrigin: 'top left',
          '--paper-h': `${paper.heightMm}mm`, '--bleed': '0mm', '--book-side': `${sideMm(paper, design.margins)}mm`, '--book-scale': bookScale(paper.widthMm),
        } as CSSProperties}
      >
        {piece
          ? <BookPageContent piece={piece} book={{ ...book, title }} content={content} design={design} pageOf={pageOf} printedOn={today} />
          : <BookCover title={title} subtitle={book.subtitle} design={design} picture={content.coverPicture} objectName={content.coverObject?.name ?? ''} />}
        {guides && (
          <div data-preview-guides className="pointer-events-none absolute inset-0 z-20">
            <div className="absolute inset-0 border border-accent-500/60" />
            <div className="absolute inset-[10mm] border border-dashed border-accent-400/70" />
            {piece?.kind === 'picture' && (piece.view === 'left' || piece.view === 'right') && (
              <>
                <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-accent-400/70" />
                <div className="absolute inset-y-0 left-1/2 w-[8mm] -translate-x-1/2 border-x border-dashed border-accent-400/40" />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
