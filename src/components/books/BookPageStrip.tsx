import type { CSSProperties } from 'react';
import { useLayoutEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../ui/Button';
import { Tip } from '../ui/Tip';
import { BookPicture } from '../print/book/BookPicture';
import type { StripPage } from './stripPages';
import type { Paper, StoryTone } from '../../lib/objectStory';

interface Props {
  tone: StoryTone;
  paper: Paper;
  /** The pages in the order they print (stripPages.ts). */
  pages: StripPage[];
  /** The page shown above, by its key. */
  current: string;
  onSelect: (page: string) => void;
  /** Opens the print view at that page; null when it cannot be opened (a new book someone else would have to save). */
  onOpenFull: ((page: string) => void) | null;
  /** Larger, labeled buttons for moving between pages, where there is room (the full-page print view). */
  prominentNav?: boolean;
}

/** A line of text on a small page, drawn as a bar. */
const Bar = ({ w, strong = false }: { w: string; strong?: boolean }) => (
  <span className={`block h-[3px] rounded-full ${strong ? 'bg-[var(--paper-ink)]' : 'bg-[var(--paper-rule)]'}`} style={{ width: w }} />
);
const Lines = ({ n }: { n: number }) => (
  <span className="mt-1.5 flex flex-col gap-1">{Array.from({ length: n }, (_, i) => <Bar key={i} w={i % 3 === 2 ? '60%' : '100%'} />)}</span>
);

function Face({ page }: { page: StripPage }) {
  const [first] = page.pictures;
  const image = (p: StripPage['pictures'][number]) => <BookPicture src={p.src} alt="" frame={p.frame} />;
  switch (page.face) {
    case 'cover':
      return (
        <>
          <span className={`relative block w-full ${first ? 'h-[72%]' : 'h-[45%] bg-[var(--paper-block)]'}`}>{first && image(first)}</span>
          <span className="block p-1.5"><Bar w="70%" strong /></span>
        </>
      );
    case 'full': return <span className="relative block h-full w-full">{first && image(first)}</span>;
    case 'grid':
      return (
        <span className="grid h-full content-center gap-1 p-1.5" style={{ gridTemplateColumns: page.pictures.length > 1 ? '1fr 1fr' : '1fr' }}>
          {page.pictures.map((p, i) => <span key={i} className="relative block aspect-square">{image(p)}</span>)}
        </span>
      );
    case 'details':
      return (
        <span className="block p-1.5">
          <Bar w="60%" strong />
          {first && <span className="relative mt-1.5 block aspect-[4/3] w-full">{image(first)}</span>}
          <Lines n={first ? 3 : 7} />
        </span>
      );
    case 'title': return <span className="flex h-full flex-col items-center pt-[32%]"><Bar w="62%" strong /><span className="mt-1.5 block w-full px-[22%]"><Bar w="100%" /></span></span>;
    default: return <span className="block p-1.5"><Bar w="55%" strong /><Lines n={6} /></span>;
  }
}

/**
 * The book's pages, small, in the order they print. A sketch of each, not the real layout. Pressing one shows it in the
 * large page above; the arrows step through them, and "Open full preview" goes to the print view
 * (pages/print/BookPrint.tsx) at the one shown.
 */
export function BookPageStrip({ tone, paper, pages, current, onSelect, onOpenFull, prominentNav = false }: Props) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const aspect = { aspectRatio: `${paper.widthMm} / ${paper.heightMm}` } as CSSProperties;

  const at = Math.max(0, pages.findIndex(p => p.key === current));
  const step = (by: -1 | 1) => onSelect(pages[at + by].key);
  // Keep the current thumbnail visible: stepping past the edge scrolls the row to it.
  const row = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const el = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row.current || !el) return;
    const { offsetLeft: left, offsetWidth: width } = el;
    const { scrollLeft, clientWidth } = row.current;
    if (left < scrollLeft || left + width > scrollLeft + clientWidth) row.current.scrollLeft = left - (clientWidth - width) / 2;
  }, [current, pages.length]);
  const arrow = `flex h-9 w-9 items-center justify-center rounded-lg disabled:opacity-30 ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`;
  const ring = isDark ? 'ring-slate-100' : 'ring-slate-800';
  if (pages.length === 0) return null;

  return (
    <section aria-labelledby="book-pages-heading" className="min-w-0 space-y-2">
      <div className={`flex items-center justify-between gap-2 ${prominentNav ? 'flex-wrap' : ''}`}>
        <div className="min-w-0">
          <h4 id="book-pages-heading" className={`text-xs font-medium ${quiet}`}>{t('books.pages.heading')}</h4>
          <p role="status" className={`truncate text-sm tabular-nums ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
            {pages[at].label} <span className={quiet}>{t('books.pages.position', { n: at + 1, total: pages.length })}</span>
          </p>
        </div>
        {prominentNav ? (
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="secondary" onClick={() => step(-1)} disabled={at === 0}>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              {t('books.pages.previous')}
            </Button>
            <Button variant="secondary" onClick={() => step(1)} disabled={at === pages.length - 1}>
              {t('books.pages.next')}
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <div className="flex shrink-0">
            <Tip text={t('books.pages.previous')} describe={false} className="inline-flex">
              <button type="button" className={arrow} disabled={at === 0} onClick={() => step(-1)} aria-label={t('books.pages.previous')}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
            </Tip>
            <Tip text={t('books.pages.next')} describe={false} className="inline-flex">
              <button type="button" className={arrow} disabled={at === pages.length - 1} onClick={() => step(1)} aria-label={t('books.pages.next')}><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
            </Tip>
          </div>
        )}
      </div>
      <ol ref={row} className="no-scrollbar flex gap-2 overflow-x-auto p-1 pb-2">
        {pages.map(p => {
          const on = p.key === current;
          return (
            <li key={p.key} className="w-16 shrink-0">
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onSelect(p.key)}
                aria-label={t('books.pages.show', { page: p.label })}
                className="group block w-full text-left"
              >
                <span
                  data-tone={tone}
                  style={{ ...aspect, ...(p.tint ? { '--paper-bg': p.tint } : {}) } as CSSProperties}
                  className={`block overflow-hidden rounded-lg bg-[var(--paper-bg)] ${on ? `ring-2 ${ring}` : `ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-300'} opacity-80 group-hover:opacity-100`}`}
                >
                  <Face page={p} />
                </span>
                <span className={`mt-1 block truncate text-center text-[11px] ${on ? (isDark ? 'text-slate-100' : 'text-slate-900') : quiet}`}>{p.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {onOpenFull && (
        <Button variant="secondary" size="sm" className="w-full" onClick={() => onOpenFull(current)}>
          <Maximize2 className="h-4 w-4" aria-hidden="true" />
          {t('books.pages.openFull')}
        </Button>
      )}
    </section>
  );
}
