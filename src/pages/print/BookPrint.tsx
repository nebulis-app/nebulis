import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Checkbox } from '../../components/ui/Checkbox';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useIsFetching, useMutation, useQuery, useQueryClient, type Query } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Printer, Save } from 'lucide-react';
import { Select } from '../../components/ui/Select';
import { Button } from '../../components/ui/Button';
import { Tip } from '../../components/ui/Tip';
import { segment, segmentGroup } from '../../components/filters/selection';
import { useTheme } from '../../hooks/useTheme';
import { useAuth } from '../../contexts/AuthContext';
import { getInputClass } from '../../components/ui/formClasses';
import { BookPageStrip } from '../../components/books/BookPageStrip';
import { stripPages } from '../../components/books/stripPages';
import { BookCover } from '../../components/print/book/BookCover';
import { BookPageContent } from '../../components/print/book/BookPages';
import { sideMm } from '../../components/print/book/pageNames';
import { BookPrintCheck, type LowRes } from '../../components/print/book/BookPrintCheck';
import { useBookContent } from '../../hooks/useBookContent';
import { failedQueries, isNotFound } from '../../lib/failedQuery';
import { QueryFailure } from '../../components/ui/QueryFailure';
import { getBook, updateBook } from '../../lib/api/books';
import { DEFAULT_PRODUCTION, productionOf, type BookProduction } from '../../lib/bookDesign';
import { nightLabel } from '../../lib/objectStory';
import { bookIssues, placePieces, type BookPiece, type PlacedPiece } from '../../lib/bookPlan';
import {
  BOOKS_HREF, BOOK_BLEEDS_MM, BOOK_TEXT_GROWTH, BOOK_PRINT_PARTS, BOOK_SOFT_DPI, PX_PER_MM, blankPagesToAdd, bookPageHeightPx, bookScale,
  pageBreaks, parsePrintShop, printShopToParams, printedDpi, sheetOf, spreadOf, bookSheets,
  BOOK_MAX_SPINE_MM, BOOK_SPINE_TEXT_MM, estimateSpineMm, wrapSheetOf, type BookSheet, type KeepBlock, type PrintShop, type Sheet,
} from '../../lib/book';

/** A dark book's paper, the same as the one-object page's. */
const DARK_PAGE = '#020617';

/** The page after the cover: the cover is page 1, the title page 2, and neither carries its number. */
const TITLE_PAGE = 2;

/**
 * A saved book of objects on paper: a cover, the opening pages, the pages of each object and the closing pages, as the
 * book's design says (lib/bookPlan.ts plans them, components/print/book draws them).
 *
 * A picture page is one sheet. Text runs over as many as it needs: browsers cannot print a page number that is only
 * known once printed into the contents, so each running part is laid out on
 * screen at the paper's width and its pages are counted there (lib/book.ts paginate), then printed on exactly that many
 * sheets. Each sheet is drawn here, edge to edge (`@page` margins are 0: Chrome clips anything drawn in them): its page
 * number, and for a print shop its bleed and crop marks. Nothing printed says where the pictures were taken.
 */
export function BookPrint() {
  const { id = '' } = useParams<{ id: string }>();
  const { t } = useTranslation('catalogs');
  const { t: tc } = useTranslation('common');
  const navigate = useNavigate();
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();

  const book = useQuery({ queryKey: ['book', id], queryFn: () => getBook(id), retry: false });
  const b = book.data;
  const content = useBookContent(b);
  const { design, paper, objects, observations, facts, coverPicture, coverObject } = content;
  const savedShop: BookProduction = design ? productionOf(design) : { ...DEFAULT_PRODUCTION };
  const shop = parsePrintShop(params, savedShop);
  const setShop = (patch: Partial<PrintShop>) => setParams(printShopToParams({ ...shop, ...patch }, savedShop), { replace: true });
  const saveShop = useMutation({
    mutationFn: () => updateBook(id, { design: { ...design!, production: { ...savedShop, ...shop } } }),
    onSuccess: updated => queryClient.setQueryData(['book', id], updated),
  });
  const shopSaved = design && Object.entries(shop).every(([key, value]) => savedShop[key as keyof PrintShop] === value);
  const dark = b?.tone === 'dark';
  // The day the book is printed, in the viewer's own zone: fixed when the page opens.
  const [printedOn] = useState(() => new Date());

  // Pages per part, counted from the screen layout. Keys as lib/bookPlan.ts gives them: 'contents', 'intro', 'index', an object's id for its first piece.
  const [pages, setPages] = useState<Record<string, number>>({});
  const [breaks, setBreaks] = useState<Record<string, number[]>>({});
  // `counted`: the breaks with room for text to grow, which set how many pages the part gets. `at`: where Chrome will
  // break it, with no such room (it lays a part out the same on screen and on paper), for the page markers and facing
  // pages. A page counted but not needed prints empty, and shows empty too.
  const measured = useCallback((key: string, counted: number[], at: number[]) => {
    setPages(p => (p[key] === counted.length + 1 ? p : { ...p, [key]: counted.length + 1 }));
    setBreaks(b => (b[key]?.join() === at.join() ? b : { ...b, [key]: at }));
  }, []);
  const pageHeight = bookPageHeightPx(paper);

  const placed: PlacedPiece[] = design ? placePieces(design, content.front, content.planned, content.back, key => pages[key] ?? 1, TITLE_PAGE) : [];
  const keys = placed.map(p => p.piece.key);
  const pageOf = (key: string) => placed.find(p => p.piece.key === key)?.page ?? TITLE_PAGE;

  // The cover for binding prints one sheet: back, spine and front. The inside pages are still laid out, unprinted, as
  // their count sets the spine's estimate.
  const wrap = shop.part === 'wrap';
  const showCover = shop.part === 'all' || shop.part === 'cover';
  const showInside = shop.part === 'all' || shop.part === 'inside';
  const layInside = showInside || wrap;
  // Page 2 is a left-hand page. Bound apart from its cover, a book starts on the right, so a blank leaf goes first when
  // there are pictures that must face their page.
  const flyleaf = !showCover && (showInside || wrap) && placed.some(p => p.piece.kind === 'picture');
  const insidePages = placed.reduce((n, p) => n + p.pages, flyleaf ? 1 : 0);
  const printedPages = wrap ? 1 : (showCover ? 1 : 0) + (showInside ? insidePages : 0);
  const blanks = wrap ? 0 : blankPagesToAdd(printedPages, shop.even);
  // Bound books have an even count: the estimate counts the inside pages so.
  const spineGuess = estimateSpineMm(insidePages + (insidePages % 2));
  const spineMm = shop.spineMm ?? spineGuess;

  const fetching = useIsFetching({ predicate: notPolled });
  const { settled, checked, lowRes } = useSettled(fetching === 0, [fetching, pages, keys.length, shop.part]);
  // Opened from a page in the editor's strip (#cover, #contents, #intro, #index or an object id): that page is shown.
  const { hash } = useLocation();
  const [picked, setPicked] = useState<{ hash: string; key: string } | null>(null);
  const current = picked && picked.hash === hash ? picked.key : decodeURIComponent(hash.slice(1));
  const setCurrent = (key: string) => setPicked({ hash, key });
  const navKeys = wrap ? ['wrap'] : [...(showCover ? ['cover'] : []), ...(showInside ? keys.filter(k => !k.startsWith('blank:')) : [])];
  const onePage = navKeys.includes(current) ? current : navKeys[0];

  // Facing pages: the book as it lies open, two printed pages side by side. Pages are counted from the layout, so a
  // chapter's picture page can face its details; the place in the book is a page number, not a part.
  // It opens this way where two pages fit and there is more than the cover to see. Read once: a print dialog changes
  // the window's width as the media queries see it.
  const [narrow] = useState(() => window.matchMedia?.('(max-width: 767px)').matches ?? false);
  const [facingChoice, setFacing] = useState<boolean | null>(null);
  const facing = (facingChoice ?? (!narrow && shop.part !== 'cover')) && !wrap;
  const firstPageOf = (key: string) => (key === 'cover' ? 1 : pageOf(key));
  // Until one is gone to, the page the address names, which moves as the pages before it are counted.
  const [pickedPage, setPickedPage] = useState<{ hash: string; page: number } | null>(null);
  const atPage = pickedPage && pickedPage.hash === hash ? pickedPage.page : firstPageOf(onePage);
  const setAtPage = (page: number) => setPickedPage({ hash, page });
  const sheets: BookSheet[] = [
    ...bookSheets(showInside ? placed.map(p => ({ key: p.piece.key, pages: p.pages })) : [], TITLE_PAGE, showCover),
  ];
  if (blanks > 0 && sheets.length) sheets.push({ key: 'blank', k: 0, page: sheets[sheets.length - 1].page + 1 });
  const sheetAt = (page: number) => sheets.find(x => x.page === page);
  const [leftPage, rightPage] = spreadOf(sheetAt(atPage) ? atPage : sheets[0]?.page ?? 1);
  const leftSheet = sheetAt(leftPage);
  const rightSheet = sheetAt(rightPage);
  // The page gone to (from the strip, or the left one when stepping), which one page shows when facing is turned off.
  const spreadKey = [sheetAt(atPage), leftSheet, rightSheet].find(x => x && x.key !== 'blank')?.key ?? navKeys[0];
  const shown = facing ? spreadKey : onePage;
  const showFacing = (on: boolean) => {
    if (on) setAtPage(firstPageOf(onePage));
    else setCurrent(spreadKey);
    setFacing(on);
  };
  const select = (key: string) => (facing ? setAtPage(firstPageOf(key)) : setCurrent(key));
  const loading = book.isLoading || content.isLoading;
  const ready = !loading && !!b;
  const pieceOf = new Map(placed.map(p => [p.piece.key, p.piece]));
  const tintOf = (key: string) => {
    const piece = pieceOf.get(key);
    return content.tint(piece && 'objectId' in piece ? piece.objectId : undefined);
  };

  // On screen one page is shown at a time, scaled to fit the window; every part stays laid out (the others off to the
  // side), as each one's pages are counted from its layout. On paper all of them print, at full size.
  const stageRef = useRef<HTMLDivElement>(null);
  const documentRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [documentHeight, setDocumentHeight] = useState(0);
  useEffect(() => {
    const stageEl = stageRef.current;
    const docEl = documentRef.current;
    if (!ready || !stageEl || !docEl || typeof ResizeObserver === 'undefined') return;
    const watch = () => {
      setStage({ width: stageEl.clientWidth, height: stageEl.clientHeight });
      setDocumentHeight(docEl.offsetHeight);
    };
    watch();
    const ro = new ResizeObserver(watch);
    ro.observe(stageEl);
    ro.observe(docEl);
    return () => ro.disconnect();
  }, [ready]);
  useEffect(() => { stageRef.current?.scrollTo?.({ top: 0 }); }, [shown]);
  const shownWidthMm = facing ? 2 * paper.widthMm + SPREAD_GAP_MM : wrap ? 2 * paper.widthMm + spineMm : paper.widthMm;
  const fit = stage.width > 0
    ? Math.min(1, (stage.width - 24) / (shownWidthMm * PX_PER_MM), (stage.height - 24) / (paper.heightMm * PX_PER_MM))
    : 1;
  // Left and right step through the pages (two at a time when facing), unless one is typing or choosing in a field.
  const step = (by: -1 | 1) => {
    if (facing) {
      const next = leftPage + 2 * by;
      if (sheetAt(next) || sheetAt(next + 1)) setAtPage(sheetAt(next) ? next : next + 1);
      return;
    }
    const next = navKeys[navKeys.indexOf(onePage) + by];
    if (next) setCurrent(next);
  };
  const stepRef = useRef(step);
  useLayoutEffect(() => { stepRef.current = step; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
      stepRef.current(e.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const quiet = 'text-[var(--paper-quiet)]';
  const sheet = wrap ? wrapSheetOf(paper, shop, spineMm) : sheetOf(paper, shop);

  // What each part shows, by its key. Drawn once as the part that is measured and printed, and again for a facing page.
  const faces: Record<string, ReactNode> = !b || !design ? {} : {
    cover: <BookCover title={b.title} subtitle={b.subtitle} design={design} picture={coverPicture} objectName={coverObject?.name ?? ''} />,
    ...Object.fromEntries(placed.map(({ piece }) => [piece.key, <BookPageContent piece={piece} book={b} content={content} design={design} pageOf={pageOf} printedOn={printedOn} />])),
  };
  const issues = !b || !design ? [] : bookIssues({
    design, title: b.title, defaultTitle: t('books.defaultTitle'), placed, nameOf: content.nameOf, bleedMm: shop.bleedMm, printedPages: insidePages + (wrap || showCover ? 1 : 0) + blanks, dark,
  });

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

  const needs = [book, objects, observations];
  if (failedQueries(needs).length > 0) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" onClick={() => navigate(BOOKS_HREF)}><ArrowLeft className="h-4 w-4" />{tc('print.back')}</Button>
        {isNotFound(book.error)
          ? <p className="text-sm text-slate-500">{t('books.notFound')}</p>
          : <QueryFailure queries={needs} />}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <style>{pageCss}</style>
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="ghost" onClick={() => navigate(`/library/books/${encodeURIComponent(id)}`)}>
          <ArrowLeft className="h-4 w-4" />
          {tc('print.back')}
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          {!wrap && (
            <div className={segmentGroup(isDark)} role="group" aria-label={t('books.view.label')}>
              <button type="button" className={segment(isDark, !facing)} aria-pressed={!facing} onClick={() => showFacing(false)}>{t('books.view.one')}</button>
              <button type="button" className={segment(isDark, facing)} aria-pressed={facing} onClick={() => showFacing(true)}>{t('books.view.facing')}</button>
            </div>
          )}
          {!settled && !loading && (
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t('books.measuring')}
            </span>
          )}
          {settled && <span className="text-xs text-slate-500">{t('books.shop.pages', { count: printedPages + blanks })}</span>}
          <Tip text={tc('print.hint')} className="inline-flex">
            <Button onClick={() => window.print()} disabled={loading || !settled}>
              <Printer className="h-4 w-4" />
              {tc('print.print')}
            </Button>
          </Tip>
        </div>
      </div>

      {/* For a print shop or a photo-book service: bleed, crop marks, an even count, the cover apart. */}
      <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm print:hidden">
        <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">{t('books.shop.title')}</legend>
        <label className="inline-flex min-h-9 items-center gap-1.5">
          {t('books.shop.bleed')}
          <Select size="sm" className="w-auto" value={String(shop.bleedMm)} onChange={e => setShop({ bleedMm: Number(e.target.value) as PrintShop['bleedMm'] })}>
            {BOOK_BLEEDS_MM.map(mm => <option key={mm} value={mm}>{mm ? t('books.shop.bleedMm', { mm }) : t('books.shop.noBleed')}</option>)}
          </Select>
        </label>
        <Checkbox className="!min-h-0 !gap-1.5" checked={shop.marks} onChange={marks => setShop({ marks })}>
          {t('books.shop.marks')}
        </Checkbox>
        <Checkbox className="!min-h-0 !gap-1.5" checked={shop.even} onChange={even => setShop({ even })} disabled={wrap}>
          {t('books.shop.even')}
        </Checkbox>
        <label className="inline-flex min-h-9 items-center gap-1.5">
          {t('books.shop.part')}
          <Select size="sm" className="w-auto" value={shop.part} onChange={e => setShop({ part: e.target.value as PrintShop['part'] })}>
            {BOOK_PRINT_PARTS.map(p => <option key={p} value={p}>{t(`books.shop.parts.${p}`)}</option>)}
          </Select>
        </label>
        {wrap && (
          <label className="inline-flex min-h-9 items-center gap-1.5">
            {t('books.shop.spine')}
            <input
              type="number"
              min={0}
              max={BOOK_MAX_SPINE_MM}
              step={0.1}
              inputMode="decimal"
              className={`${getInputClass(isDark)} !h-8 !w-20 !px-3 !py-0 !text-xs tabular-nums`}
              value={shop.spineMm ?? ''}
              placeholder={String(spineGuess)}
              onChange={e => {
                const mm = e.target.value === '' ? null : Number(e.target.value);
                setShop({ spineMm: mm !== null && Number.isFinite(mm) ? Math.min(BOOK_MAX_SPINE_MM, Math.max(0, mm)) : null });
              }}
            />
            {t('books.shop.mm')}
          </label>
        )}
        {isAdmin && design && !shopSaved && (
          <Button variant="secondary" size="sm" onClick={() => saveShop.mutate()} disabled={saveShop.isPending}>
            {saveShop.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {t('books.save')}
          </Button>
        )}
      </fieldset>
      {wrap && (
        <p className="text-xs text-slate-500 print:hidden">
          {t('books.shop.spineHint', { mm: spineGuess, count: insidePages + (insidePages % 2) })}
        </p>
      )}
      {ready && (
        // Its room is kept while the pages are first counted, and it stays while they are counted again, so the page
        // below does not move.
        <div className={checked ? '' : 'invisible'}>
          <BookPrintCheck issues={shop.part === 'cover' ? issues.filter(i => i.kind === 'title') : issues} lowRes={lowRes} />
        </div>
      )}

      {loading || !b || !design ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" /> : (
        <>
        <div
          ref={stageRef}
          className="h-[calc(100dvh-38rem)] min-h-[10rem] overflow-hidden rounded-xl bg-slate-500/10 p-3 print:h-auto print:min-h-0 print:overflow-visible print:bg-transparent print:p-0"
        >
        <div
          className="mx-auto h-[calc(var(--doc-h)*var(--fit))] w-[calc(var(--shown-w)*var(--fit))] print:h-auto print:w-auto"
          style={{ '--paper-w': `${paper.widthMm}mm`, '--shown-w': `${shownWidthMm}mm`, '--fit': fit, '--doc-h': `${documentHeight}px` } as CSSProperties}
        >
        <div
          ref={documentRef}
          data-print-document
          data-tone={b.tone}
          data-book-style={design.style}
          style={{ '--paper-h': `${paper.heightMm}mm`, '--book-side': `${sideMm(paper, design.margins)}mm`, '--book-scale': bookScale(paper.widthMm) } as CSSProperties}
          className="w-[var(--paper-w)] origin-top-left text-[10.5pt] leading-snug text-[var(--paper-ink)] [transform:scale(var(--fit))] print:w-auto print:max-w-none print:[transform:none]"
        >
          {showCover && (
            // The cover: page 1, its picture out to the bleed, without a number.
            <section
              data-book-part="cover"
              style={tinted(content.tint())}
              className={`${!facing && shown === 'cover' ? '' : OFFSCREEN} relative h-[var(--paper-h)] overflow-hidden rounded-lg shadow-xl print:h-[calc(var(--sheet-h)_-_0.2mm)] print:rounded-none print:shadow-none bg-[var(--paper-bg)]`}
            >
              <div className="absolute inset-0 flex flex-col print:inset-[var(--slug)]">{faces.cover}</div>
              <SheetOverlays count={1} firstPage={null} sheet={sheet} />
            </section>
          )}

          {wrap && (
            // The cover for binding: back, spine and front on one sheet, the bleed and marks round all of it.
            <section
              data-book-part="wrap"
              className="relative h-[var(--paper-h)] w-[var(--wrap-w)] overflow-hidden rounded-lg bg-[var(--paper-bg)] shadow-xl print:h-[calc(var(--sheet-h)_-_0.2mm)] print:w-auto print:rounded-none print:shadow-none"
              style={{ '--wrap-w': `${2 * paper.widthMm + spineMm}mm`, ...tinted(content.tint()) } as CSSProperties}
            >
              <div className="absolute inset-0 flex print:inset-[var(--slug)]">
                <div data-wrap-back className="relative h-full w-[calc(var(--paper-w)_+_var(--bleed))] shrink-0 px-[calc(var(--bleed)_+_16mm)] py-[calc(var(--bleed)_+_20mm)]">
                  {design.backText?.trim() ? (
                    <p className="whitespace-pre-line text-[11pt] leading-relaxed">{design.backText}</p>
                  ) : (
                    <p className={`absolute inset-x-0 bottom-[calc(var(--bleed)_+_16mm)] text-center text-[9pt] ${quiet}`}>
                      {[t('books.ends.objects', { count: facts.objects }), facts.first && facts.last ? (facts.first === facts.last ? nightLabel(facts.first) : `${nightLabel(facts.first)} – ${nightLabel(facts.last)}`) : null].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
                <div data-wrap-spine className="flex h-full shrink-0 items-center justify-center overflow-hidden" style={{ width: `${spineMm}mm` }}>
                  {spineMm >= BOOK_SPINE_TEXT_MM && (
                    // Read from top to bottom, as English book spines are.
                    <p className="max-h-[calc(var(--paper-h)_-_30mm)] overflow-hidden whitespace-nowrap font-display font-bold leading-none [writing-mode:vertical-rl]" style={{ fontSize: `${Math.min(spineMm * 0.5, 6)}mm` }}>
                      {design.spineText?.trim() || b.title}
                    </p>
                  )}
                </div>
                <div data-wrap-front className="relative flex h-full w-[calc(var(--paper-w)_+_var(--bleed))] shrink-0 flex-col">{faces.cover}</div>
              </div>
              {/* On screen, where the spine folds. On paper, a printer's fold marks in the marks band. */}
              {[paper.widthMm, paper.widthMm + spineMm].map(x => (
                <div key={x} aria-hidden="true" className="absolute inset-y-0 border-l border-dashed border-[var(--paper-quiet)] print:hidden" style={{ left: `${x}mm` }} />
              ))}
              <SheetOverlays count={1} firstPage={null} sheet={sheet} />
              {/* After the marks band, which would paint over them. */}
              {sheet.slug > 0 && [sheet.edge + paper.widthMm, sheet.edge + paper.widthMm + spineMm].flatMap(x => [0, sheet.height - (sheet.slug - MARK_GAP_MM)].map(y => (
                <div key={`${x}-${y}`} aria-hidden="true" className="absolute hidden bg-[var(--paper-mark)] print:block"
                  style={{ left: `${x - MARK_WEIGHT_MM / 2}mm`, top: `${y}mm`, width: `${MARK_WEIGHT_MM}mm`, height: `${sheet.slug - MARK_GAP_MM}mm` }} />
              )))}
            </section>
          )}

          {flyleaf && showInside && <BlankSheet name="flyleaf" sheet={sheet} />}

          {layInside && placed.map(({ piece, page }) => (piece.sheet === 'plate' ? (
            <section
              key={piece.key}
              data-book-part={piece.key}
              style={tinted(tintOf(piece.key))}
              className={`${!facing && shown === piece.key ? '' : OFFSCREEN} ${wrap ? 'print:hidden' : ''} relative h-[var(--paper-h)] break-before-page overflow-hidden rounded-lg bg-[var(--paper-bg)] shadow-xl print:h-[calc(var(--sheet-h)_-_0.2mm)] print:rounded-none print:shadow-none`}
            >
              <div className="absolute inset-0 print:inset-[var(--slug)]">{faces[piece.key]}</div>
              <SheetOverlays count={1} firstPage={null} sheet={sheet} />
            </section>
          ) : (
            <BookPart key={piece.key} unprinted={wrap} shown={!facing && shown === piece.key} partKey={piece.key} tint={tintOf(piece.key)} pageHeight={pageHeight}
              pages={pages} breaks={breaks} firstPage={piece.numbered ? page : null} sheet={sheet} onPages={measured}>
              {faces[piece.key]}
            </BookPart>
          )))}

          {blanks > 0 && (
            // So the count is even. Printed only.
            <BlankSheet name="blank" sheet={sheet} />
          )}

          {facing && (
            // Screen only: the two pages that face each other, each drawn again from its part's content.
            <div data-spread className="flex print:hidden" style={{ gap: `${SPREAD_GAP_MM}mm` }}>
              {[leftSheet, rightSheet].map((x, i) => (
                <SheetFace
                  key={x ? `${x.key}-${x.k}` : `empty${i}`}
                  sheet={x ?? null}
                  piece={x ? pieceOf.get(x.key) ?? null : null}
                  tint={x ? tintOf(x.key) : null}
                  content={x ? faces[x.key] : null}
                  breaks={x ? breaks[x.key] ?? [] : []}
                  pageHeight={pageHeight}
                  number={x && pieceOf.get(x.key)?.numbered ? pageOf(x.key) + x.k : null}
                  label={x ? t('books.view.page', { page: x.page }) : ''}
                />
              ))}
            </div>
          )}
        </div>
        </div>
        </div>
        {!wrap && (
        <div className="print:hidden">
          <BookPageStrip
            tone={b.tone}
            paper={paper}
            pages={stripPages(content, showInside ? placed.map(p => p.piece) : [], showCover, t)}
            current={shown}
            onSelect={select}
            onOpenFull={null}
            prominentNav
          />
        </div>
        )}
        </>
      )}
    </div>
  );
}

/** Gap between two facing pages on screen, in mm. */
const SPREAD_GAP_MM = 6;

/** The paper's color for pages that take theirs from a picture. */
const tinted = (color: string | null) => (color ? ({ '--paper-bg': color } as CSSProperties) : undefined);

/** A sheet with nothing on it but a print shop's marks. On paper only. */
function BlankSheet({ name, sheet }: { name: string; sheet: Sheet }) {
  return (
    <section data-book-part={name} className="relative hidden break-before-page bg-[var(--paper-bg)] print:block print:h-[calc(var(--sheet-h)_-_0.2mm)]">
      <SheetOverlays count={1} firstPage={null} sheet={sheet} />
    </section>
  );
}

/**
 * One printed page shown on its own, for facing pages: its part's content drawn again and moved up to where that page
 * starts (`breaks`, as measured on the part), cut off where the next one starts, inside the page's margins. Screen only.
 */
function SheetFace({ sheet, piece, tint, content, breaks, pageHeight, number, label }: {
  sheet: BookSheet | null;
  /** What the page belongs to; null for the cover and a blank page. */
  piece: BookPiece | null;
  tint: string | null;
  content: ReactNode;
  breaks: number[];
  pageHeight: number;
  number: number | null;
  label: string;
}) {
  const paperBox = 'relative h-[var(--paper-h)] w-[var(--paper-w)] shrink-0 overflow-hidden rounded-lg';
  // Beside the cover, and after the last page: nothing, as in a book lying open.
  if (!sheet) return <div className={paperBox} aria-hidden="true" />;
  const face = `${paperBox} bg-[var(--paper-bg)] shadow-xl`;
  if (sheet.key === 'blank') return <section className={face} aria-label={label} data-face="blank" data-page={sheet.page} />;
  if (sheet.key === 'cover' || piece?.sheet === 'plate') {
    return (
      <section className={face} style={tinted(tint)} aria-label={label} data-face={sheet.key} data-page={sheet.page}>
        <div className={`absolute inset-0 ${piece ? '' : 'flex flex-col'}`}>{content}</div>
      </section>
    );
  }
  // A page counted for room to grow that the content does not reach: empty, as it prints.
  const start = sheet.k === 0 ? 0 : breaks[sheet.k - 1];
  const end = start === undefined ? undefined : breaks[sheet.k] ?? start + pageHeight;
  return (
    <section className={face} style={tinted(tint)} aria-label={label} data-face={sheet.key} data-page={sheet.page}>
      {start !== undefined && end !== undefined && (
        <div className="absolute inset-x-[var(--book-side)] top-[14mm] overflow-hidden" style={{ height: `${Math.min(end - start, pageHeight)}px` }}>
          <div className="flow-root" style={{ marginTop: `${-start}px` }}>{content}</div>
        </div>
      )}
      {number !== null && (
        <div className="absolute inset-x-0 text-center text-[8pt] tabular-nums text-[var(--paper-quiet)]" style={{ top: 'calc(var(--paper-h) - 10mm)' }} aria-hidden="true">
          {number}
        </div>
      )}
    </section>
  );
}

/**
 * One part of the book on its own pages. On screen, a sheet of the paper's width. On paper, it starts a new sheet and
 * takes exactly the sheets counted for it, its padding repeated on each one as that page's margins; it counts the pages
 * its content takes and reports them.
 */
function BookPart({ shown, unprinted = false, partKey, tint, pageHeight, pages, breaks, firstPage, sheet, onPages, children }: {
  /** On screen, whether this is the page being looked at; the others wait off to the side. */
  shown: boolean;
  /** Laid out and counted, but left off paper (the cover for binding prints alone). */
  unprinted?: boolean;
  partKey: string;
  /** The page color taken from a picture; null for the plain paper. */
  tint: string | null;
  pageHeight: number;
  /** Pages counted for every part; this one is held to its count on paper. */
  pages: Record<string, number>;
  /** Where each part's later pages start on screen, in px from the top of its content. */
  breaks: Record<string, number[]>;
  /** The number printed on its first page; null for a page that carries none (the title page, the closing page). */
  firstPage: number | null;
  sheet: Sheet;
  onPages: (key: string, counted: number[], at: number[]) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const count = pages[partKey] ?? 1;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      // Laid out for print, the part is at the sheet's width with no screen scaling: counting then would change the
      // number of sheets while the browser is printing them.
      if (window.matchMedia?.('print').matches) return;
      const blocks = keepBlocks(el);
      const height = contentHeight(el);
      onPages(partKey, pageBreaks(blocks, height, pageHeight, BOOK_TEXT_GROWTH), pageBreaks(blocks, height, pageHeight));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [partKey, pageHeight, onPages]);
  return (
    <section
      // A hair short of its last sheet's end, so rounding never opens one more.
      className={`${shown ? '' : OFFSCREEN} ${unprinted ? 'print:hidden' : ''} relative min-h-[calc(var(--sheets)_*_var(--paper-h))] break-before-page rounded-lg shadow-xl print:min-h-0 print:h-[calc(var(--sheets)_*_var(--sheet-h)_-_0.2mm)] print:rounded-none print:shadow-none bg-[var(--paper-bg)]`}
      style={{ '--sheets': count, ...tinted(tint) } as CSSProperties}
      data-book-part={partKey}
    >
      {/* The padding is each page's margin (BOOK_MARGIN_MM), plus the bleed and the marks' band on paper; it repeats on
          every sheet the part runs over. Only the inner box is measured. */}
      <div className="px-[var(--book-side)] pb-[16mm] pt-[14mm] print:px-[calc(var(--edge)_+_var(--book-side))] print:pb-[calc(var(--edge)_+_16mm)] print:pt-[calc(var(--edge)_+_14mm)] print:[-webkit-box-decoration-break:clone] print:[box-decoration-break:clone]">
        <div ref={ref} className="flow-root">{children}</div>
      </div>
      <SheetOverlays count={count} firstPage={firstPage} sheet={sheet} breaks={breaks[partKey] ?? []} />
    </section>
  );
}

/** A page not being looked at: laid out at full size, so its pages can be counted, but out of sight. Screen only. */
const OFFSCREEN = '[@media_screen]:absolute [@media_screen]:-left-[9999px] [@media_screen]:top-0 [@media_screen]:w-[var(--paper-w)] [@media_screen]:invisible [@media_screen]:pointer-events-none';

/** Line of a crop mark, in mm. */
const MARK_WEIGHT_MM = 0.25;
/** Gap between a crop mark and the bleed, so a mark never shows on a page trimmed a little off. */
const MARK_GAP_MM = 2;

/**
 * What is drawn on each printed sheet of a part, on paper only: the page number at the foot of the trimmed page, and
 * for a print shop a white band outside the bleed with the crop marks on the trim lines.
 */
function SheetOverlays({ count, firstPage, sheet, breaks = [] }: { count: number; firstPage: number | null; sheet: Sheet; breaks?: number[] }) {
  const at = (k: number, mm: number) => `calc(${k} * var(--sheet-h) + ${mm}mm)`;
  const sheetTop = (k: number) => `calc(${k} * var(--sheet-h))`;
  const markLen = sheet.slug - MARK_GAP_MM;
  // Everything is placed from the sheet's left edge, in mm: the right edge depends on how wide the browser lays the page.
  const line = 'absolute hidden bg-[var(--paper-mark)] print:block';
  const band = 'absolute hidden bg-[var(--paper-band)] print:block';
  return (
    <>
      {/* On screen a part's pages run together; a line marks where each next page starts, with its number. */}
      {breaks.map((y, i) => (
        <div
          key={`break${i}`}
          aria-hidden="true"
          data-sheet-break
          className="absolute inset-x-0 z-10 border-t border-dashed border-[var(--paper-quiet)] print:hidden"
          style={{ top: `calc(14mm + ${y}px)` }}
        >
          {firstPage !== null && (
            <span className="absolute right-2 top-0.5 rounded-lg bg-[var(--paper-bg)] px-1 text-[8pt] tabular-nums text-[var(--paper-quiet)]">{firstPage + i + 1}</span>
          )}
        </div>
      ))}
      {Array.from({ length: count }, (_, k) => (
        <div key={k} aria-hidden="true">
          {firstPage !== null && (
            <div
              className="absolute inset-x-0 hidden text-center text-[8pt] tabular-nums text-[var(--paper-quiet)] print:block"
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
  const k = shownScale(root);
  let bottom = 0;
  for (const child of root.children) bottom = Math.max(bottom, (child.getBoundingClientRect().bottom - top) / k);
  return bottom;
}

/** How much the page is scaled down to fit the window: the layout is measured at full size whatever it is. */
function shownScale(el: HTMLElement): number {
  const width = el.offsetWidth;
  return width ? el.getBoundingClientRect().width / width || 1 : 1;
}

/** The blocks of a part that must not be cut, in px from its top. A heading marked to stay with what follows is joined to it. */
function keepBlocks(root: HTMLElement): KeepBlock[] {
  const top = root.getBoundingClientRect().top;
  const k = shownScale(root);
  const els = [...root.querySelectorAll<HTMLElement>('[data-keep]')];
  const out: KeepBlock[] = [];
  let pendingTop: number | null = null;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.height === 0) continue;
    const blockTop: number = pendingTop ?? (r.top - top) / k;
    if (el.dataset.keep === 'next') {
      pendingTop = blockTop;
      continue;
    }
    out.push({ top: blockTop, bottom: (r.bottom - top) / k, fixed: pendingTop === null && isPicture(el) });
    pendingTop = null;
  }
  if (pendingTop !== null) out.push({ top: pendingTop, bottom: pendingTop + 1 });
  return out;
}

/** A block that is only pictures (with at most a short caption each): it prints at the size it has on screen. */
function isPicture(el: HTMLElement): boolean {
  const imgs = el.querySelectorAll('img');
  return imgs.length > 0 && (el.textContent ?? '').trim().length <= imgs.length * 24;
}

/** Not a request asked again on a timer: those are the top bar's (telescopes, alerts), never the book's. */
const notPolled = (query: Query) => !query.observers.some(o => o.options.refetchInterval);

/**
 * `settled` once nothing is being fetched (`idle`) and every picture on the page has loaded, checked again whenever `deps`
 * change. Then also lists the pictures that would look soft, under BOOK_SOFT_DPI at the size they take on the page
 * (the editor warns at the same line): each picture once, on the cover or in its chapter, at its lowest. `checked` and
 * that list stay from the last time while it is checked again.
 */
function useSettled(idle: boolean, deps: unknown[]): { settled: boolean; checked: boolean; lowRes: LowRes[] } {
  const key = JSON.stringify(deps);
  const [state, setState] = useState<{ key: string; lowRes: LowRes[] } | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => {
      // A facing page draws its pictures again: count each picture once, in its part.
      const images = [...document.querySelectorAll<HTMLImageElement>('[data-print-document] img')].filter(i => !i.closest('[data-spread]'));
      const doc = document.querySelector<HTMLElement>('[data-print-document]');
      const k = doc ? shownScale(doc) : 1;
      if (images.every(i => i.complete)) {
        const soft = new Map<string, LowRes>();
        for (const img of images) {
          const r = img.getBoundingClientRect();
          if (!img.naturalWidth || !r.width) continue;
          const dpi = shownDpi(img, r.width / k / PX_PER_MM, r.height / k / PX_PER_MM);
          if (dpi >= BOOK_SOFT_DPI) continue;
          const onCover = !!img.closest('[data-book-part="cover"], [data-book-part="wrap"]');
          const where = `${onCover}:${img.alt}`;
          if (!soft.has(where) || soft.get(where)!.dpi > dpi) soft.set(where, { name: img.alt, dpi, onCover });
        }
        const lowRes = [...soft.values()];
        setState({ key, lowRes });
        window.clearInterval(timer);
      }
    }, 600);
    return () => window.clearInterval(timer);
  }, [key]);
  // A chapter still being fetched has nothing to load yet, so loaded pictures alone would call it ready too soon.
  const settled = idle && state?.key === key;
  return { settled, checked: state !== null, lowRes: state?.lowRes ?? [] };
}

/** A picture's dots per inch in the box it takes, allowing for one turned on its side or shown whole in a larger box (BookPicture). */
function shownDpi(img: HTMLImageElement, widthMm: number, heightMm: number): number {
  const [w, h] = img.dataset.turned ? [img.naturalHeight, img.naturalWidth] : [img.naturalWidth, img.naturalHeight];
  if (img.dataset.fit !== 'contain') return printedDpi(w, h, widthMm, heightMm);
  return Math.round(Math.max(w / (widthMm / 25.4), h / (heightMm / 25.4)));
}
