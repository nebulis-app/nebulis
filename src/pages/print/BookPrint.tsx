import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useIsFetching, useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, Loader2, Printer } from 'lucide-react';
import { Select } from '../../components/ui/Select';
import { Button } from '../../components/ui/Button';
import { StoryChapter } from '../../components/print/StoryChapter';
import { getBook } from '../../lib/api/books';
import { getAllProcessedImagesForObject, getLibraryObjects } from '../../lib/api/library';
import { getObservations } from '../../lib/api/observations';
import { PAPERS, pickStoryPicture, printableUrl } from '../../lib/objectStory';
import {
  BOOK_BLEEDS_MM, BOOK_MARGIN_MM, BOOK_PRINT_PARTS, PRINT_DPI, PX_PER_MM, blankPagesToAdd, bookIndex, bookPageHeightPx, firstNights,
  orderBookObjects, paginate, paragraphs, parsePrintShop, printShopToParams, printedDpi, sheetOf, startPages,
  type KeepBlock, type PrintShop, type Sheet,
} from '../../lib/book';

/** A dark book's paper, the same as the one-object page's. */
const DARK_PAGE = '#020617';

/** The page the contents start on: the cover is page 1 and carries no number. */
const CONTENTS_PAGE = 2;

/**
 * A saved book of objects on paper: a cover, the contents with page numbers, the introduction, one chapter per object
 * (components/print/StoryChapter.tsx), each starting on a new page, and a closing index.
 *
 * Browsers cannot print a page number that is only known once printed into the contents, so each part is laid out on
 * screen at the paper's width and its pages are counted there (lib/book.ts paginate), then printed on exactly that many
 * sheets. Each sheet is drawn here, edge to edge (`@page` margins are 0: Chrome clips anything drawn in them): its page
 * number, and for a print shop its bleed and crop marks. Nothing printed says where the pictures were taken.
 */
export function BookPrint() {
  const { id = '' } = useParams<{ id: string }>();
  const { t } = useTranslation('catalogs');
  const { t: tc } = useTranslation('common');
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const shop = parsePrintShop(params);
  const setShop = (patch: Partial<PrintShop>) => setParams(printShopToParams({ ...shop, ...patch }), { replace: true });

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

  const showCover = shop.part !== 'inside';
  const showInside = shop.part !== 'cover';
  const insidePages = keys.reduce((n, k) => n + (pages[k] ?? 1), 0);
  const printedPages = (showCover ? 1 : 0) + (showInside ? insidePages : 0);
  const blanks = blankPagesToAdd(printedPages, shop.even);
  const forShop = shop.bleedMm > 0 || shop.marks || shop.even || shop.part !== 'all';

  const fetching = useIsFetching();
  const { settled, lowRes } = useSettled([fetching, pages, chapters.length, shop.part]);
  const loading = book.isLoading || objects.isLoading || observations.isLoading;
  const quiet = dark ? 'text-slate-400' : 'text-slate-500';
  const sheet = sheetOf(paper, shop);

  // Every page is a sheet drawn here, edge to edge: the @page margins are 0, as Chrome prints nothing in them but its
  // own margin boxes. The sheet's sizes reach the parts through custom properties: on screen they are the trimmed
  // page's (no bleed, no marks), on paper the sheet's. Left out on paper: the app's backdrop (fixed, so on every
  // sheet), html's colour fade (a print taken mid-fade keeps the old colour) and its scrollbar gutter (it narrows the
  // sheet, which puts the right-hand marks off the trim line).
  const pageCss = `[data-print-document] { --edge: 0mm; --bleed: 0mm; --slug: 0mm; --sheet-h: ${paper.heightMm}mm; }
@media print {
  @page { size: ${sheet.width}mm ${sheet.height}mm; margin: 0; }
  html, html body { background: ${dark ? DARK_PAGE : '#ffffff'} !important; transition: none !important; }
  html { scrollbar-gutter: auto !important; overflow: visible !important; }
  html body::before, html body::after { display: none !important; }
  [data-print-document] { --edge: ${sheet.edge}mm; --bleed: ${sheet.bleed}mm; --slug: ${sheet.slug}mm; --sheet-h: ${sheet.height}mm; }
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
          {settled && <span className="text-xs text-slate-500">{t('books.shop.pages', { count: printedPages + blanks })}</span>}
          <span className="text-xs text-slate-500">{tc('print.hint')}</span>
          <Button onClick={() => window.print()} disabled={loading || !settled}>
            <Printer className="h-4 w-4" />
            {tc('print.print')}
          </Button>
        </div>
      </div>

      {/* For a print shop or a photo-book service: bleed, crop marks, an even count, the cover apart. */}
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm print:hidden">
        <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">{t('books.shop.title')}</legend>
        <label className="inline-flex items-center gap-1.5">
          {t('books.shop.bleed')}
          <Select size="sm" className="w-auto" value={String(shop.bleedMm)} onChange={e => setShop({ bleedMm: Number(e.target.value) as PrintShop['bleedMm'] })}>
            {BOOK_BLEEDS_MM.map(mm => <option key={mm} value={mm}>{mm ? t('books.shop.bleedMm', { mm }) : t('books.shop.noBleed')}</option>)}
          </Select>
        </label>
        <label className="inline-flex items-center gap-1.5">
          <input type="checkbox" checked={shop.marks} onChange={e => setShop({ marks: e.target.checked })} />
          {t('books.shop.marks')}
        </label>
        <label className="inline-flex items-center gap-1.5">
          <input type="checkbox" checked={shop.even} onChange={e => setShop({ even: e.target.checked })} />
          {t('books.shop.even')}
        </label>
        <label className="inline-flex items-center gap-1.5">
          {t('books.shop.part')}
          <Select size="sm" className="w-auto" value={shop.part} onChange={e => setShop({ part: e.target.value as PrintShop['part'] })}>
            {BOOK_PRINT_PARTS.map(p => <option key={p} value={p}>{t(`books.shop.parts.${p}`)}</option>)}
          </Select>
        </label>
      </fieldset>
      {forShop && settled && lowRes.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-amber-600 print:hidden" role="status">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {t('books.shop.lowRes', { dpi: PRINT_DPI, list: lowRes.map(r => `${r.name} (${r.dpi} dpi)`).join(', ') })}
        </p>
      )}

      {loading || !b ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" /> : (
        <div
          data-print-document
          data-tone={b.tone}
          style={{ '--paper-w': `${paper.widthMm}mm`, '--paper-h': `${paper.heightMm}mm` } as CSSProperties}
          className={`mx-auto max-w-[var(--paper-w)] space-y-6 text-[10.5pt] leading-snug print:max-w-none print:space-y-0 ${dark ? 'text-slate-100' : 'text-slate-900'}`}
        >
          {showCover && (
            // The cover: page 1, its picture out to the bleed, without a number.
            <section
              data-book-part="cover"
              className={`relative h-[var(--paper-h)] overflow-hidden rounded-lg shadow-xl print:h-[calc(var(--sheet-h)_-_0.2mm)] print:rounded-none print:shadow-none ${dark ? 'bg-[#020617]' : 'bg-white'}`}
            >
              <div className="absolute inset-0 flex flex-col print:inset-[var(--slug)]">
                {coverPicture ? (
                  <img src={printableUrl(coverPicture)} alt={coverObject?.name ?? ''} className="h-[72%] w-full object-cover" />
                ) : (
                  <div className={`h-[45%] w-full ${dark ? 'bg-slate-900' : 'bg-slate-100'}`} />
                )}
                <div className="flex flex-1 flex-col justify-between px-[calc(var(--bleed)_+_14mm)] pb-[calc(var(--bleed)_+_12mm)] pt-[12mm]">
                  <div>
                    <h1 className="text-[28pt] font-bold leading-tight">{b.title}</h1>
                    {b.subtitle && <p className={`mt-2 text-[13pt] ${quiet}`}>{b.subtitle}</p>}
                  </div>
                  <p className={`text-[8pt] ${quiet}`}>Nebulis</p>
                </div>
              </div>
              <SheetOverlays count={1} firstPage={null} sheet={sheet} dark={dark} />
            </section>
          )}

          {showInside && (
            <>
              <BookPart partKey="contents" dark={dark} pageHeight={pageHeight} pages={pages} firstPage={pageOf('contents')} sheet={sheet} onPages={measured}>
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
                <BookPart partKey="intro" dark={dark} pageHeight={pageHeight} pages={pages} firstPage={pageOf('intro')} sheet={sheet} onPages={measured}>
                  <h2 className="mb-4 text-[18pt] font-bold" data-keep="next">{t('books.introduction')}</h2>
                  {intro.map((p, i) => <p key={i} className="mb-3 whitespace-pre-line">{p}</p>)}
                </BookPart>
              )}

              {chapters.map(c => (
                <BookPart key={c.id} partKey={c.id} dark={dark} pageHeight={pageHeight} pages={pages} firstPage={pageOf(c.id)} sheet={sheet} onPages={measured}>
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
                <BookPart partKey="index" dark={dark} pageHeight={pageHeight} pages={pages} firstPage={pageOf('index')} sheet={sheet} onPages={measured}>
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
            </>
          )}

          {blanks > 0 && (
            // A blank last page, so the count is even. Printed only.
            <section
              data-book-part="blank"
              className={`relative hidden break-before-page print:block print:h-[calc(var(--sheet-h)_-_0.2mm)] ${dark ? 'bg-[#020617]' : 'bg-white'}`}
            >
              <SheetOverlays count={1} firstPage={null} sheet={sheet} dark={dark} />
            </section>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * One part of the book on its own pages. On screen, a sheet of the paper's width. On paper, it starts a new sheet and
 * takes exactly the sheets counted for it, its padding repeated on each one as that page's margins; it counts the pages
 * its content takes and reports them.
 */
function BookPart({ partKey, dark, pageHeight, pages, firstPage, sheet, onPages, children }: {
  partKey: string;
  dark: boolean;
  pageHeight: number;
  /** Pages counted for every part; this one is held to its count on paper. */
  pages: Record<string, number>;
  /** The number printed on its first page. */
  firstPage: number;
  sheet: Sheet;
  onPages: (key: string, pages: number) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const count = pages[partKey] ?? 1;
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
      // A hair short of its last sheet's end, so rounding never opens one more.
      className={`relative break-before-page rounded-lg shadow-xl print:h-[calc(var(--sheets)_*_var(--sheet-h)_-_0.2mm)] print:rounded-none print:shadow-none ${dark ? 'bg-[#020617]' : 'bg-white'}`}
      style={{ '--sheets': count } as CSSProperties}
      data-book-part={partKey}
    >
      {/* The padding is each page's margin (BOOK_MARGIN_MM), plus the bleed and the marks' band on paper; it repeats on
          every sheet the part runs over. Only the inner box is measured. */}
      <div className="px-[14mm] pb-[16mm] pt-[14mm] print:px-[calc(var(--edge)_+_14mm)] print:pb-[calc(var(--edge)_+_16mm)] print:pt-[calc(var(--edge)_+_14mm)] print:[-webkit-box-decoration-break:clone] print:[box-decoration-break:clone]">
        <div ref={ref} className="flow-root">{children}</div>
      </div>
      <SheetOverlays count={count} firstPage={firstPage} sheet={sheet} dark={dark} />
    </section>
  );
}

/** Line of a crop mark, in mm. */
const MARK_WEIGHT_MM = 0.25;
/** Gap between a crop mark and the bleed, so a mark never shows on a page trimmed a little off. */
const MARK_GAP_MM = 2;

/**
 * What is drawn on each printed sheet of a part, on paper only: the page number at the foot of the trimmed page, and
 * for a print shop a white band outside the bleed with the crop marks on the trim lines.
 */
function SheetOverlays({ count, firstPage, sheet, dark }: { count: number; firstPage: number | null; sheet: Sheet; dark: boolean }) {
  const at = (k: number, mm: number) => `calc(${k} * var(--sheet-h) + ${mm}mm)`;
  const sheetTop = (k: number) => `calc(${k} * var(--sheet-h))`;
  const markLen = sheet.slug - MARK_GAP_MM;
  // Everything is placed from the sheet's left edge, in mm: the right edge depends on how wide the browser lays the page.
  const line = 'absolute hidden bg-black print:block';
  const band = 'absolute hidden bg-white print:block';
  return (
    <>
      {Array.from({ length: count }, (_, k) => (
        <div key={k} aria-hidden="true">
          {firstPage !== null && (
            <div
              className={`absolute inset-x-0 hidden text-center text-[8pt] tabular-nums print:block ${dark ? 'text-slate-500' : 'text-slate-400'}`}
              style={{ top: at(k, sheet.height - sheet.edge - 10) }}
            >
              {firstPage + k}
            </div>
          )}
          {sheet.slug > 0 && (
            <>
              <div className={`${band} inset-x-0`} style={{ top: sheetTop(k), height: `${sheet.slug}mm` }} />
              <div className={`${band} inset-x-0`} style={{ top: at(k, sheet.height - sheet.slug), height: `${sheet.slug}mm` }} />
              <div className={`${band} left-0`} style={{ top: sheetTop(k), height: `${sheet.height}mm`, width: `${sheet.slug}mm` }} />
              <div className={band} style={{ top: sheetTop(k), left: `${sheet.width - sheet.slug}mm`, height: `${sheet.height}mm`, width: `${sheet.slug}mm` }} />
              {/* Horizontal marks on the top and bottom trim lines, then vertical marks on the side trim lines. */}
              {[sheet.edge, sheet.height - sheet.edge].map(y => (
                <div key={`h${y}`}>
                  <div className={`${line} left-0`} style={{ top: at(k, y - MARK_WEIGHT_MM / 2), width: `${markLen}mm`, height: `${MARK_WEIGHT_MM}mm` }} />
                  <div className={line} style={{ top: at(k, y - MARK_WEIGHT_MM / 2), left: `${sheet.width - markLen}mm`, width: `${markLen}mm`, height: `${MARK_WEIGHT_MM}mm` }} />
                </div>
              ))}
              {[0, sheet.height - markLen].map(y => (
                <div key={`v${y}`}>
                  <div className={line} style={{ top: at(k, y), left: `${sheet.edge - MARK_WEIGHT_MM / 2}mm`, width: `${MARK_WEIGHT_MM}mm`, height: `${markLen}mm` }} />
                  <div className={line} style={{ top: at(k, y), left: `${sheet.width - sheet.edge - MARK_WEIGHT_MM / 2}mm`, width: `${MARK_WEIGHT_MM}mm`, height: `${markLen}mm` }} />
                </div>
              ))}
            </>
          )}
        </div>
      ))}
    </>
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

interface LowRes { name: string; dpi: number }

/**
 * True once every picture on the page has loaded, checked again whenever `deps` change. Then also lists the pictures
 * that print under PRINT_DPI at the size they take on the page.
 */
function useSettled(deps: unknown[]): { settled: boolean; lowRes: LowRes[] } {
  const key = JSON.stringify(deps);
  const [state, setState] = useState<{ key: string; lowRes: LowRes[] } | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const images = [...document.querySelectorAll<HTMLImageElement>('[data-print-document] img')];
      if (images.every(i => i.complete)) {
        const lowRes = images.flatMap(img => {
          const r = img.getBoundingClientRect();
          if (!img.naturalWidth || !r.width) return [];
          const dpi = printedDpi(img.naturalWidth, img.naturalHeight, r.width / PX_PER_MM, r.height / PX_PER_MM);
          return dpi < PRINT_DPI ? [{ name: img.alt, dpi }] : [];
        });
        setState({ key, lowRes });
        window.clearInterval(timer);
      }
    }, 600);
    return () => window.clearInterval(timer);
  }, [key]);
  return { settled: state?.key === key, lowRes: state?.key === key ? state.lowRes : [] };
}
