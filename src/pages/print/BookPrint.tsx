import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useIsFetching, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Printer } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { StoryChapter } from '../../components/print/StoryChapter';
import { getBook } from '../../lib/api/books';
import { getAllProcessedImagesForObject, getLibraryObjects } from '../../lib/api/library';
import { getObservations } from '../../lib/api/observations';
import { PAPERS, pickStoryPicture, printableUrl } from '../../lib/objectStory';
import {
  BOOK_MARGIN_MM, bookIndex, bookPageAreaMm, bookPageHeightPx, firstNights, orderBookObjects, paginate, paragraphs, startPages,
  type KeepBlock,
} from '../../lib/book';

/** A dark book's paper: Chrome's own dark canvas, which is what it prints in the page margins. */
const DARK_PAGE = '#121212';

/** The page the contents start on: the cover is page 1 and carries no number. */
const CONTENTS_PAGE = 2;

/**
 * A saved book of objects on paper: a cover, the contents with page numbers, the introduction, one chapter per object
 * (components/print/StoryChapter.tsx), each starting on a new page, and a closing index.
 *
 * Browsers cannot print a page number that is only known once printed into the contents, so each part is laid out on
 * screen at the paper's width and its pages are counted there (lib/book.ts paginate); the printed footer carries the
 * browser's own page counter, so the two can be checked against each other. Nothing printed says where the pictures
 * were taken.
 */
export function BookPrint() {
  const { id = '' } = useParams<{ id: string }>();
  const { t } = useTranslation('catalogs');
  const { t: tc } = useTranslation('common');
  const navigate = useNavigate();

  const book = useQuery({ queryKey: ['book', id], queryFn: () => getBook(id), retry: false });
  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 5 * 60 * 1000 });
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });
  const coverImages = useQuery({
    queryKey: ['processed-images-all', book.data?.coverObjectId],
    queryFn: () => getAllProcessedImagesForObject(book.data!.coverObjectId!),
    enabled: !!book.data?.coverObjectId,
  });

  const b = book.data;
  const paper = PAPERS.find(p => p.id === b?.paper) ?? PAPERS[0];
  const dark = b?.tone === 'dark';
  const chapters = b ? orderBookObjects(b.objectIds, objects.data ?? [], b.order, firstNights(observations.data ?? [])) : [];
  const intro = paragraphs(b?.introduction ?? null);
  const coverObject = objects.data?.find(o => o.id === b?.coverObjectId);
  const coverPicture = coverObject ? pickStoryPicture(coverImages.data ?? [], coverObject.galleryImage, b?.coverImageId ?? null) : null;

  // Pages per part, counted from the screen layout. Keys: 'contents', 'intro', 'index', and each object id.
  const [pages, setPages] = useState<Record<string, number>>({});
  const measured = useCallback((key: string, n: number) => setPages(p => (p[key] === n ? p : { ...p, [key]: n })), []);
  const pageHeight = bookPageHeightPx(paper);

  const keys = ['contents', ...(intro.length ? ['intro'] : []), ...chapters.map(c => c.id), ...(b && b.index !== 'none' ? ['index'] : [])];
  const starts = startPages(keys.map(k => pages[k] ?? 1), CONTENTS_PAGE);
  const pageOf = (key: string) => starts[keys.indexOf(key)];
  const indexGroups = b ? bookIndex(chapters.map(c => ({
    id: c.id, name: c.name, catalogId: c.catalogId, constellation: c.constellation || null, page: pageOf(c.id),
  })), b.index) : [];

  const fetching = useIsFetching();
  const settled = useSettled([fetching, pages, chapters.length]);
  const loading = book.isLoading || objects.isLoading || observations.isLoading;
  const quiet = dark ? 'text-slate-400' : 'text-slate-500';

  // Chrome paints a page's margins (where the number sits) in the canvas colour of the color-scheme, never in the
  // page's own background: white for light, #121212 for dark. A dark book is that same dark, so margin and page meet.
  // The app's backdrop (fixed, so on every sheet) is left out.
  const pageCss = `@media print {
  @page { size: ${paper.css}; margin: ${BOOK_MARGIN_MM.top}mm 0 ${BOOK_MARGIN_MM.bottom}mm 0;
    @bottom-center { content: counter(page); font-size: 8pt; color: ${dark ? '#64748b' : '#94a3b8'}; } }
  @page :first { margin: 0; @bottom-center { content: none; } }
  html, html body { background: ${dark ? DARK_PAGE : '#ffffff'} !important; color-scheme: ${dark ? 'dark' : 'light'} !important; }
  html body::before, html body::after { display: none !important; }
}`;

  if (book.isError) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" onClick={() => navigate('/catalogs/books')}><ArrowLeft className="h-4 w-4" />{tc('print.back')}</Button>
        <p className="text-sm text-slate-500">{t('books.notFound')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <style>{pageCss}</style>
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="ghost" onClick={() => navigate(`/catalogs/books/${encodeURIComponent(id)}`)}>
          <ArrowLeft className="h-4 w-4" />
          {tc('print.back')}
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          {!settled && !loading && (
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t('books.measuring')}
            </span>
          )}
          <span className="text-xs text-slate-500">{tc('print.hint')}</span>
          <Button onClick={() => window.print()} disabled={loading || !settled}>
            <Printer className="h-4 w-4" />
            {tc('print.print')}
          </Button>
        </div>
      </div>

      {loading || !b ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" /> : (
        <div
          data-print-document
          data-tone={b.tone}
          style={{ '--paper-w': `${paper.widthMm}mm`, '--paper-h': `${paper.heightMm}mm` } as CSSProperties}
          className={`mx-auto max-w-[var(--paper-w)] space-y-6 text-[10.5pt] leading-snug print:max-w-none print:space-y-0 ${dark ? 'text-slate-100' : 'text-slate-900'}`}
        >
          {/* The cover: page 1, edge to edge and without a number (@page :first). */}
          <section
            className={`relative flex h-[var(--paper-h)] flex-col overflow-hidden rounded-lg shadow-xl print:h-[calc(var(--paper-h)_-_1mm)] print:rounded-none print:shadow-none ${dark ? 'bg-[#121212]' : 'bg-white'}`}
          >
            {coverPicture ? (
              <img src={printableUrl(coverPicture)} alt={coverObject?.name ?? ''} className="h-[72%] w-full object-cover" />
            ) : (
              <div className={`h-[45%] w-full ${dark ? 'bg-slate-900' : 'bg-slate-100'}`} />
            )}
            <div className="flex flex-1 flex-col justify-between px-[14mm] py-[12mm]">
              <div>
                <h1 className="text-[28pt] font-bold leading-tight">{b.title}</h1>
                {b.subtitle && <p className={`mt-2 text-[13pt] ${quiet}`}>{b.subtitle}</p>}
              </div>
              <p className={`text-[8pt] ${quiet}`}>Nebulis</p>
            </div>
          </section>

          <BookPart partKey="contents" dark={dark} pageHeight={pageHeight} pages={pages} areaMm={bookPageAreaMm(paper)} onPages={measured}>
            <h2 className="mb-4 text-[18pt] font-bold" data-keep="next">{t('books.contents')}</h2>
            <ol className="space-y-1.5">
              {intro.length > 0 && <TocLine label={t('books.introduction')} page={pageOf('intro')} dark={dark} />}
              {chapters.map(c => (
                <TocLine key={c.id} label={c.name} detail={c.catalogId !== c.name ? c.catalogId : null} page={pageOf(c.id)} dark={dark} />
              ))}
              {b.index !== 'none' && <TocLine label={t('books.index')} page={pageOf('index')} dark={dark} />}
            </ol>
          </BookPart>

          {intro.length > 0 && (
            <BookPart partKey="intro" dark={dark} pageHeight={pageHeight} pages={pages} areaMm={bookPageAreaMm(paper)} onPages={measured}>
              <h2 className="mb-4 text-[18pt] font-bold" data-keep="next">{t('books.introduction')}</h2>
              {intro.map((p, i) => <p key={i} className="mb-3 whitespace-pre-line">{p}</p>)}
            </BookPart>
          )}

          {chapters.map(c => (
            <BookPart key={c.id} partKey={c.id} dark={dark} pageHeight={pageHeight} pages={pages} areaMm={bookPageAreaMm(paper)} onPages={measured}>
              <StoryChapter
                objectId={c.id}
                parts={b.parts}
                dark={dark}
                picture={null}
                inBook={{ pictureMaxMm: Math.round((paper.heightMm - BOOK_MARGIN_MM.top - BOOK_MARGIN_MM.bottom) * 0.6) }}
              />
            </BookPart>
          ))}

          {b.index !== 'none' && (
            <BookPart partKey="index" dark={dark} pageHeight={pageHeight} pages={pages} areaMm={bookPageAreaMm(paper)} onPages={measured}>
              <h2 className="mb-4 text-[18pt] font-bold" data-keep="next">{t('books.index')}</h2>
              {indexGroups.map(g => (
                <div key={g.key || '-'} className="mb-3">
                  <h3 className={`mb-1 break-after-avoid text-[9pt] font-semibold uppercase tracking-wide ${quiet}`} data-keep="next">
                    {g.key || t('books.indexOther')}
                  </h3>
                  <ol className="space-y-0.5">
                    {g.entries.map(e => (
                      <TocLine key={e.id} label={e.name} detail={e.catalogId !== e.name ? e.catalogId : null} page={e.page} dark={dark} small />
                    ))}
                  </ol>
                </div>
              ))}
            </BookPart>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * One part of the book on its own pages. On screen, a sheet of the paper's width; on paper, it starts a new page and
 * the page margins come from `@page`. It counts the pages its content takes and reports them.
 */
function BookPart({ partKey, dark, pageHeight, pages, areaMm, onPages, children }: {
  partKey: string;
  dark: boolean;
  pageHeight: number;
  /** Pages counted for every part; this one is held to its count on paper. */
  pages: Record<string, number>;
  /** Height of one page's content area, in mm. */
  areaMm: number;
  onPages: (key: string, pages: number) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => onPages(partKey, paginate(keepBlocks(el), contentHeight(el), pageHeight));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [partKey, pageHeight, onPages]);
  return (
    <section
      // Same as BOOK_MARGIN_MM: on paper the @page margins take over.
      className={`break-before-page rounded-lg px-[14mm] pb-[16mm] pt-[14mm] shadow-xl print:min-h-[var(--part-h)] print:rounded-none print:py-0 print:shadow-none ${dark ? 'bg-[#121212]' : 'bg-white'}`}
      // On paper the part fills exactly the pages the contents give it, so the next one starts where they say. A hair
      // short of the last page's end, so rounding never opens one more.
      style={{ '--part-h': `${(pages[partKey] ?? 1) * areaMm - 1}mm` } as CSSProperties}
      data-book-part={partKey}
    >
      {/* The padding above is the screen's stand-in for the page margins; only this inner box is measured. */}
      <div ref={ref} className="flow-root">{children}</div>
    </section>
  );
}

/** Where the part's content ends: its last box, without a bottom margin, which the browser drops at a page break. */
function contentHeight(root: HTMLElement): number {
  const top = root.getBoundingClientRect().top;
  let bottom = 0;
  for (const child of root.children) bottom = Math.max(bottom, child.getBoundingClientRect().bottom - top);
  return bottom;
}

/** The blocks of a part that must not be cut, in px from its top. A heading marked to stay with what follows is joined to it. */
function keepBlocks(root: HTMLElement): KeepBlock[] {
  const top = root.getBoundingClientRect().top;
  const els = [...root.querySelectorAll<HTMLElement>('[data-keep]')];
  const out: KeepBlock[] = [];
  let pendingTop: number | null = null;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.height === 0) continue;
    const blockTop: number = pendingTop ?? r.top - top;
    if (el.dataset.keep === 'next') {
      pendingTop = blockTop;
      continue;
    }
    out.push({ top: blockTop, bottom: r.bottom - top });
    pendingTop = null;
  }
  if (pendingTop !== null) out.push({ top: pendingTop, bottom: pendingTop + 1 });
  return out;
}

function TocLine({ label, detail, page, dark, small }: { label: string; detail?: string | null; page: number; dark: boolean; small?: boolean }) {
  return (
    <li className={`flex items-baseline gap-2 break-inside-avoid ${small ? 'text-[9.5pt]' : ''}`} data-keep>
      <span>
        {label}
        {detail && <span className={dark ? ' text-slate-400' : ' text-slate-500'}> {detail}</span>}
      </span>
      <span className={`min-w-4 flex-1 border-b border-dotted ${dark ? 'border-slate-700' : 'border-slate-300'}`} aria-hidden="true" />
      <span className="tabular-nums">{page}</span>
    </li>
  );
}

/** True once every picture on the page has loaded, checked again whenever `deps` change. */
function useSettled(deps: unknown[]): boolean {
  const key = JSON.stringify(deps);
  const [settledFor, setSettledFor] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const images = [...document.querySelectorAll<HTMLImageElement>('[data-print-document] img')];
      if (images.every(i => i.complete)) {
        setSettledFor(key);
        window.clearInterval(timer);
      }
    }, 600);
    return () => window.clearInterval(timer);
  }, [key]);
  return settledFor === key;
}
