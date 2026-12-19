import type { CSSProperties, ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../ui/Button';
import { Tip } from '../ui/Tip';
import { getLibraryObjectThumbnailUrl } from '../../lib/api/library';
import type { Paper, StoryTone } from '../../lib/objectStory';
import type { AstroObject } from '../../types';

interface Props {
  tone: StoryTone;
  paper: Paper;
  /** The cover picture's address, or null for a cover without one. */
  coverSrc: string | null;
  /** The chapters in the order they print (lib/book.ts orderBookObjects). */
  chapters: Pick<AstroObject, 'id' | 'name' | 'catalogId' | 'galleryImage' | 'galleryImageVersion'>[];
  hasIntro: boolean;
  hasIndex: boolean;
  /** Whether a chapter starts with its picture (the "Picture" part). */
  chapterPicture: boolean;
  /** The page shown above, by its part key ('cover', 'contents', 'intro', an object id or 'index'). */
  current: string;
  onSelect: (part: string) => void;
  /** Opens the print view at that part; null when it cannot be opened (a new book someone else would have to save). */
  onOpenFull: ((part: string) => void) | null;
  /** The print view can leave out the cover or everything inside it. */
  showCover?: boolean;
  showInside?: boolean;
}

/** A line of text on a small page, drawn as a bar. */
const Bar = ({ w, strong = false }: { w: string; strong?: boolean }) => (
  <span className={`block h-[3px] rounded-full ${strong ? 'bg-[var(--paper-ink)]' : 'bg-[var(--paper-rule)]'}`} style={{ width: w }} />
);
const Lines = ({ n }: { n: number }) => (
  <span className="mt-1.5 flex flex-col gap-1">{Array.from({ length: n }, (_, i) => <Bar key={i} w={i % 3 === 2 ? '60%' : '100%'} />)}</span>
);

/**
 * The book's parts as small pages, in the order they print: the cover, the contents, the introduction, a page for each
 * object and the index. A sketch of each, not the real layout. Pressing one shows it in the large page above; the arrows
 * step through them, and "Open full preview" goes to the print view (pages/print/BookPrint.tsx) at the one shown.
 */
export function BookPageStrip({ tone, paper, coverSrc, chapters, hasIntro, hasIndex, chapterPicture, current, onSelect, onOpenFull, showCover = true, showInside = true }: Props) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const aspect = { aspectRatio: `${paper.widthMm} / ${paper.heightMm}` } as CSSProperties;

  const all: { key: string; label: string; face: ReactNode }[] = [
    {
      key: 'cover',
      label: t('books.pages.cover'),
      face: (
        <>
          {coverSrc ? <img src={coverSrc} alt="" loading="lazy" className="h-[72%] w-full object-cover" /> : <span className="block h-[45%] bg-[var(--paper-block)]" />}
          <span className="block p-1.5"><Bar w="70%" strong /></span>
        </>
      ),
    },
    {
      key: 'title',
      label: t('books.pages.title'),
      face: <span className="flex h-full flex-col items-center pt-[32%]"><Bar w="62%" strong /><span className="mt-1.5 block w-full px-[22%]"><Bar w="100%" /></span></span>,
    },
    { key: 'contents', label: t('books.contents'), face: <span className="block p-1.5"><Bar w="55%" strong /><Lines n={Math.min(6, chapters.length + 1)} /></span> },
    ...(hasIntro ? [{ key: 'intro', label: t('books.introduction'), face: <span className="block p-1.5"><Bar w="65%" strong /><Lines n={7} /></span> }] : []),
    ...chapters.map(c => ({
      key: c.id,
      label: c.catalogId && c.catalogId !== c.name ? c.catalogId : c.name,
      face: (
        <span className="block p-1.5">
          <Bar w="60%" strong />
          {chapterPicture && (
            <img
              src={getLibraryObjectThumbnailUrl(c.id, 160, 160, c.galleryImageVersion ?? c.galleryImage)}
              alt=""
              loading="lazy"
              className="mt-1.5 aspect-[4/3] w-full object-cover"
            />
          )}
          <Lines n={chapterPicture ? 3 : 7} />
        </span>
      ),
    })),
    ...(hasIndex ? [{ key: 'index', label: t('books.index'), face: <span className="block p-1.5"><Bar w="40%" strong /><Lines n={7} /></span> }] : []),
    { key: 'colophon', label: t('books.ends.about'), face: <span className="block p-1.5"><Bar w="55%" strong /><Lines n={3} /></span> },
  ];

  const pages = all.filter(p => (p.key === 'cover' ? showCover : showInside));
  const at = Math.max(0, pages.findIndex(p => p.key === current));
  const step = (by: -1 | 1) => onSelect(pages[at + by].key);
  const arrow = `flex h-9 w-9 items-center justify-center rounded-lg disabled:opacity-30 ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`;
  const ring = isDark ? 'ring-slate-100' : 'ring-slate-800';

  return (
    <section aria-labelledby="book-pages-heading" className="min-w-0 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h4 id="book-pages-heading" className={`text-xs font-medium ${quiet}`}>{t('books.pages.heading')}</h4>
          <p role="status" className={`truncate text-sm tabular-nums ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
            {pages[at].label} <span className={quiet}>{t('books.pages.position', { n: at + 1, total: pages.length })}</span>
          </p>
        </div>
        <div className="flex shrink-0">
          <Tip text={t('books.pages.previous')} describe={false} className="inline-flex">
            <button type="button" className={arrow} disabled={at === 0} onClick={() => step(-1)} aria-label={t('books.pages.previous')}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
          </Tip>
          <Tip text={t('books.pages.next')} describe={false} className="inline-flex">
            <button type="button" className={arrow} disabled={at === pages.length - 1} onClick={() => step(1)} aria-label={t('books.pages.next')}><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
          </Tip>
        </div>
      </div>
      <ol className="flex gap-2 overflow-x-auto p-1 pb-2">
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
                  style={aspect}
                  className={`block overflow-hidden rounded-lg bg-[var(--paper-bg)] ${on ? `ring-2 ${ring}` : `ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-300'} opacity-80 group-hover:opacity-100`}`}
                >
                  {p.face}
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
