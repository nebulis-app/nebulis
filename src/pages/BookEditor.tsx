import { useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Loader2, Printer, Save } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { PageTitleRow } from '../components/ui/PageTitleRow';
import { Button } from '../components/ui/Button';
import { Select } from '../components/ui/Select';
import { Tip } from '../components/ui/Tip';
import { ConfirmModal } from '../components/ConfirmModal';
import { ObjectPicker } from '../components/books/ObjectPicker';
import { AddSeveralMenu } from '../components/books/AddSeveralMenu';
import { BookCoverPictures } from '../components/books/BookCoverPictures';
import { BookPagePreview } from '../components/books/BookPagePreview';
import { BookReviewModal } from '../components/books/BookReviewModal';
import { PreviewBox } from '../components/books/PreviewBox';
import { BookObjectTiles } from '../components/books/BookObjectTiles';
import { BookPageStrip } from '../components/books/BookPageStrip';
import { stripPages } from '../components/books/stripPages';
import { CoverEditor } from '../components/books/design/CoverEditor';
import { Field } from '../components/books/design/Field';
import { LookFields } from '../components/books/design/LookFields';
import { ObjectPageEditor } from '../components/books/design/ObjectPageEditor';
import { PageFields } from '../components/books/design/PageFields';
import { PageList } from '../components/books/design/PageList';
import { StylePicker } from '../components/books/design/StylePicker';
import { TextEditModal } from '../components/books/design/TextEditModal';
import { sectionTitle } from '../components/print/book/pageNames';
import { segment, segmentGroup } from '../components/filters/selection';
import { useBookContent, type BookDraft } from '../hooks/useBookContent';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { Checkbox } from '../components/ui/Checkbox';
import { getHelperClass, getInputClass, getLabelClass } from '../components/ui/formClasses';
import {
  BOOK_ORDERS, BOOKS_QUERY_KEY, createBook, getBook, updateBook, type Book, type BookBody,
} from '../lib/api/books';
import { getLibraryObjects } from '../lib/api/library';
import { listAlbums } from '../lib/api/shares';
import { getObservations } from '../lib/api/observations';
import { getCatalogProgress } from '../lib/api/catalogs';
import { PAPERS, STORY_PARTS } from '../lib/objectStory';
import { usePictureSize } from '../hooks/usePictureSize';
import {
  BOOK_BACK_PAGES, BOOK_FRONT_PAGES, BOOK_MARGINS, BOOK_SECTIONS, WHOLE_FRAME, designOf, hasPageFields, isChanged, newDesign, styleTone, withStyle,
  type BookDesign,
} from '../lib/bookDesign';
import { placePieces } from '../lib/bookPlan';
import { BOOKS_HREF, BOOK_SOFT_DPI, appendIds, bookStartState, coverDpi, nightYears, objectsOfYear, parseBookStart, type BookStart } from '../lib/book';

type Draft = BookDraft;
type StepId = 'paper' | 'objects' | 'name' | 'look' | 'every' | 'order' | 'pages';
type WordPage = 'dedication' | 'introduction' | 'author' | 'closing';

const EMPTY: Draft = {
  title: '',
  subtitle: null,
  introduction: null,
  coverObjectId: null,
  coverImageId: null,
  objectIds: [],
  order: 'manual',
  index: 'constellation',
  paper: 'a4',
  tone: styleTone('photo'),
  // As the server's default: the night-by-night Moon and weather is off until asked for.
  parts: STORY_PARTS.filter(p => p !== 'conditions'),
  albumId: null,
  objectImageIds: {},
  picturesPerObject: 1,
  objectPictureIds: {},
  pictureLayout: 'stacked',
  chapterLayout: 'picture',
  design: newDesign('photo'),
};

/**
 * Makes or changes a book of objects. "Whole book" holds what is in it (objects picked one by one, or a catalog, a year or
 * the library at once), its name, its look and the pages before and after the objects; "This page" changes only the page
 * shown in the preview. Saved on the server, so it can be printed again after new nights (pages/print/BookPrint.tsx).
 */
export function BookEditor() {
  const { id = 'new' } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const location = useLocation();
  const isNew = id === 'new';
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const saved = useQuery({ queryKey: ['book', id], queryFn: () => getBook(id), enabled: !isNew, retry: false });
  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 5 * 60 * 1000 });

  if (!isNew && saved.isError) {
    return (
      <div className="space-y-4">
        <PageTitleRow nested title={t('books.title')} isDark={isDark} back={{ to: BOOKS_HREF, label: t('books.title') }} showStats={false} stats={[]} />
        <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('books.notFound')}</p>
      </div>
    );
  }
  if ((!isNew && !saved.data) || objects.isLoading) return <Loader2 className="h-5 w-5 animate-spin text-slate-400" />;
  // Keyed by the book's id: the draft starts from the saved book, and saving keeps the open step and preview place.
  const start = isNew ? { ...parseBookStart(params), ...bookStartState(location.state) } : null;
  return <BookForm key={saved.data?.id ?? 'new'} id={id} saved={saved.data ?? null} start={start} />;
}

/** The book as the form holds it: everything but what the server sets. */
function draftOf(book: Book): Draft {
  return {
    title: book.title, subtitle: book.subtitle, introduction: book.introduction, coverObjectId: book.coverObjectId,
    coverImageId: book.coverImageId, objectIds: book.objectIds, order: book.order, index: book.index, paper: book.paper,
    tone: book.tone, parts: book.parts, albumId: book.albumId, objectImageIds: book.objectImageIds,
    picturesPerObject: book.picturesPerObject ?? 1, objectPictureIds: book.objectPictureIds ?? {},
    pictureLayout: book.pictureLayout ?? 'stacked',
    chapterLayout: book.chapterLayout ?? 'detailed',
    // A book saved before designs opens as the observing record it is; saving it writes that down.
    design: designOf(book),
  };
}

/** A new book is a photo book; one made from an album shows as many of its pictures as the album asked for. */
function startDesign(pictures: number | undefined): BookDesign {
  const design = newDesign('photo');
  return pictures === undefined ? design : { ...design, look: { ...design.look, pictures } };
}

function BookForm({ id, saved, start }: { id: string; saved: Book | null; start: BookStart | null }) {
  const isNew = !saved;
  const { t } = useTranslation('catalogs');
  const { t: to } = useTranslation('observations');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const input = getInputClass(isDark);
  const label = getLabelClass(isDark);
  const helper = getHelperClass(isDark);
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const panel = `space-y-4 rounded-2xl border p-5 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`;
  const subheading = `font-display text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`;
  const subpanel = `space-y-3 rounded-xl border p-4 ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`;

  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 5 * 60 * 1000 });
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });

  const [draft, setDraft] = useState<Draft>(() => {
    if (saved) return draftOf(saved);
    // Ids no longer in the library are dropped, and the cover with them.
    const known = new Set((objects.data ?? []).map(o => o.id));
    const objectIds = (start?.objectIds ?? []).filter(i => known.has(i));
    // No cover chosen: the first object's picture, so a book made from a list has one without a trip to the dropdown.
    const cover = start?.coverObjectId && objectIds.includes(start.coverObjectId) ? start.coverObjectId : objectIds[0] ?? null;
    return {
      ...EMPTY,
      title: start?.title ?? t('books.defaultTitle'),
      subtitle: start?.subtitle ?? null,
      objectIds,
      order: start?.order ?? EMPTY.order,
      coverObjectId: cover,
      coverImageId: cover && cover === start?.coverObjectId ? start.coverImageId ?? null : null,
      albumId: start?.albumId ?? null,
      objectImageIds: start?.objectImageIds ?? {},
      picturesPerObject: start?.picturesPerObject ?? EMPTY.picturesPerObject,
      objectPictureIds: start?.objectPictureIds ?? {},
      design: startDesign(start?.picturesPerObject),
    };
  });
  const [dirty, setDirty] = useState(false);
  // One step open at a time keeps the page short; its header keeps a summary of what is chosen inside.
  const [openStep, setOpenStep] = useState<StepId | null>(() => (draft.objectIds.length === 0 ? 'objects' : 'paper'));
  const [editingPage, setEditingPage] = useState<WordPage | null>(null);
  const [toneTouched, setToneTouched] = useState(false);
  const [marginsTouched, setMarginsTouched] = useState(false);
  const [pagesTouched, setPagesTouched] = useState(false);
  const [guides, setGuides] = useState(false);
  const toggleStep = (step: StepId) => setOpenStep(current => current === step ? null : step);
  // Back goes to the album the book was made from, as long as that album is still there.
  const albums = useQuery({ queryKey: ['albums'], queryFn: listAlbums, enabled: !!draft.albumId });
  const album = albums.data?.find(a => a.id === draft.albumId);
  const back = album
    ? { to: `/library/albums/${encodeURIComponent(album.id)}`, label: album.title || t('books.title') }
    : { to: BOOKS_HREF, label: t('books.title') };
  const edit = (patch: Partial<Draft>) => { setDraft(d => ({ ...d, ...patch })); setDirty(true); };

  const byId = useMemo(() => new Map((objects.data ?? []).map(o => [o.id, o])), [objects.data]);
  const pickable = useMemo(() => (objects.data ?? []).filter(o => !draft.objectIds.includes(o.id)), [objects.data, draft.objectIds]);
  // The first objects added to an empty book with no cover make the first one the cover. Later adds never change it,
  // so choosing "No picture" afterwards sticks.
  const withObjects = (next: string[]): Partial<Draft> => ({
    objectIds: next,
    ...(draft.objectIds.length === 0 && !draft.coverObjectId && next.length > 0 ? { coverObjectId: next[0], coverImageId: null } : {}),
  });
  const add = (ids: string[]) => edit(withObjects(appendIds(draft.objectIds, ids.filter(i => byId.has(i)))));
  // What the last "Add several" did, said next to the button: it can add a hundred objects or none.
  const [added, setAdded] = useState<number | null>(null);
  const addSeveral = (ids: string[]) => {
    const next = appendIds(draft.objectIds, ids.filter(i => byId.has(i)));
    setAdded(next.length - draft.objectIds.length);
    if (next.length > draft.objectIds.length) edit(withObjects(next));
  };
  const [clearing, setClearing] = useState(false);
  const move = (i: number, by: -1 | 1) => {
    const ids = [...draft.objectIds];
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    edit({ objectIds: ids });
  };
  const removeAt = (objectId: string) => edit({
    objectIds: draft.objectIds.filter(x => x !== objectId),
    ...(draft.coverObjectId === objectId ? { coverObjectId: null, coverImageId: null } : {}),
  });

  const addCatalog = useMutation({
    mutationFn: (catalog: string) => getCatalogProgress(catalog),
    onSuccess: p => addSeveral(p.objects.filter(o => o.isImaged && o.libraryObjectId && !o.imagedVia).map(o => o.libraryObjectId!)),
  });
  const years = nightYears(observations.data ?? []);

  const design = draft.design ?? designOf(draft);
  const setDesign = (patch: Partial<BookDesign>) => edit({ design: { ...design, ...patch } });
  const title = draft.title.trim() || t('books.defaultTitle');
  // The same content the print view draws (pages/print/BookPrint.tsx).
  const content = useBookContent(draft);
  const { paper, coverPicture } = content;
  const coverSize = usePictureSize(coverPicture);
  const softCover = coverSize ? coverDpi(coverSize, paper, coverPicture ? design.coverTitle : 'below', design.coverFrame ?? WHOLE_FRAME) : null;

  const save = useMutation({
    mutationFn: async (): Promise<Book> => {
      const body: BookBody = { ...draft, title: draft.title.trim() || t('books.defaultTitle') };
      return isNew ? createBook(body) : updateBook(id, body);
    },
    onSuccess: book => {
      queryClient.setQueryData(['book', book.id], book);
      void queryClient.invalidateQueries({ queryKey: BOOKS_QUERY_KEY });
      if (isNew) navigate(`/library/books/${encodeURIComponent(book.id)}`, { replace: true });
    },
  });
  const guard = useLeaveGuard(dirty && isAdmin);
  // The print view, at one part when one is named (its `data-book-part`): the cover, contents, intro, index or an object id.
  const print = (book: Book, part?: string) => navigate(`/print/book/${encodeURIComponent(book.id)}${part ? `#${encodeURIComponent(part)}` : ''}`);
  // Only an admin can save, so anyone else prints the book as it is saved. A failed save stays here and says so.
  const saveAndPrint = (part?: string) => {
    if (isAdmin && (dirty || isNew)) save.mutate(undefined, { onSuccess: book => print(book, part) });
    else if (saved) print(saved, part);
  };
  const canOpen = draft.objectIds.length > 0 && !save.isPending && !(isNew && !isAdmin);
  // The pages in printed order; how many each takes is only known once the print view has laid the book out.
  const pieces = placePieces(design, content.front, content.planned, content.back, () => 1, 2).map(p => p.piece);
  const strip = stripPages(content, pieces, true, t);
  // The page shown in the preview. One that is gone (its object removed, its text emptied) falls back to the cover.
  const [shown, setShown] = useState('cover');
  const page = strip.some(p => p.key === shown) ? shown : 'cover';
  const piece = pieces.find(p => p.key === page) ?? null;
  const pageLabel = strip.find(p => p.key === page)?.label ?? t('books.pages.cover');
  const [scope, setScope] = useState<'book' | 'page'>('book');

  const pageOf = (key: string) => {
    const i = strip.findIndex(p => p.key === key);
    return i >= 0 ? i + 1 : 1;
  };
  const pageView = <BookPagePreview piece={piece} book={draft} content={content} title={title} label={piece ? pageLabel : t('books.preview.label')} guides={guides} pageOf={pageOf} />;
  const stripView = (
    <BookPageStrip tone={draft.tone} paper={paper} pages={strip} current={page} onSelect={setShown} onOpenFull={canOpen ? saveAndPrint : null} />
  );
  // "No index" is the book's own older setting: the index counts as out while it says so.
  const backShown = draft.index === 'none' ? design.back.filter(p => p !== 'index') : design.back;
  const setBack = (pages: BookDesign['back']) => {
    setPagesTouched(true);
    edit({
      design: { ...design, back: pages }, ...(pages.includes('index') && draft.index === 'none' ? { index: 'constellation' as const } : {}),
    });
  };
  const fields = (p: BookDesign['front'][number] | BookDesign['back'][number]) => (
    hasPageFields(p) ? <PageFields page={p} draft={draft} design={design} onDraft={edit} onDesign={setDesign} /> : null
  );
  const groups = design.sections === 'none' ? [] : [...new Set(content.planned.map(o => o.group ?? 'other'))];
  const stepPage = (by: -1 | 1) => { const next = strip[strip.findIndex(p => p.key === page) + by]; if (next) setShown(next.key); };
  const [reviewing, setReviewing] = useState(false);
  const changed = content.chapters.map(c => c.id).filter(oid => isChanged(design, oid));
  const picturesLabel = (n: number) => n === 0 ? t('books.picturesPer.all') : n === 1 ? t('books.picturesPer.one') : t('books.picturesPer.upTo', { n });
  const summaries: Record<StepId, string> = {
    paper: [to(`objectStory.paper.${draft.paper}`), to(`objectStory.tone.${draft.tone}`), t(`books.margins.${design.margins}`)].join(' · '),
    objects: t('books.objects', { count: draft.objectIds.length }),
    name: [title, draft.subtitle?.trim(), design.coverAuthor?.trim()].filter(Boolean).join(' · '),
    look: t(`books.styles.${design.style}`),
    every: [t(`books.layouts.${design.look.layout}`), picturesLabel(design.look.pictures), t(`books.nights.${design.look.nights}`)].join(' · '),
    order: [t(`books.order.${draft.order}`), t(`books.sections.${design.sections}`)].join(' · '),
    pages: t('books.shop.pages', { count: content.front.length + content.back.length }),
  };
  const wordOf = (page: string): { text: string; onEdit: () => void } | null => {
    if (page === 'dedication') return { text: design.dedication ?? '', onEdit: () => setEditingPage('dedication') };
    if (page === 'introduction') return { text: draft.introduction ?? '', onEdit: () => setEditingPage('introduction') };
    if (page === 'author') return { text: design.authorText ?? '', onEdit: () => setEditingPage('author') };
    if (page === 'closing') return { text: design.closingText ?? '', onEdit: () => setEditingPage('closing') };
    return null;
  };
  const pageWords = (page: WordPage) => {
    if (page === 'dedication') return { label: t('books.design.dedicationText'), value: design.dedication ?? '', maxLength: 2000, rows: 3, save: (value: string | null) => setDesign({ dedication: value }) };
    if (page === 'introduction') return { label: t('books.design.introductionText'), value: draft.introduction ?? '', maxLength: 20000, rows: 8, save: (value: string | null) => edit({ introduction: value }) };
    if (page === 'author') return { label: t('books.design.authorText'), value: design.authorText ?? '', maxLength: 5000, rows: 4, save: (value: string | null) => setDesign({ authorText: value }) };
    return { label: t('books.design.closingText'), value: design.closingText ?? '', maxLength: 1000, rows: 3, save: (value: string | null) => setDesign({ closingText: value }) };
  };
  const editingWords = editingPage ? pageWords(editingPage) : null;
  const nameFields = (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <label className={label} htmlFor="book-title">{t('books.fields.title')}</label>
        <input id="book-title" className={input} value={draft.title} maxLength={200} onChange={e => edit({ title: e.target.value })} />
      </div>
      <div>
        <label className={label} htmlFor="book-subtitle">{t('books.fields.subtitle')}</label>
        <input id="book-subtitle" className={input} value={draft.subtitle ?? ''} maxLength={300} onChange={e => edit({ subtitle: e.target.value || null })} />
      </div>
      <div>
        <label className={label} htmlFor="book-author">{t('books.design.author')}</label>
        <input id="book-author" className={input} value={design.coverAuthor ?? ''} maxLength={200} onChange={e => setDesign({ coverAuthor: e.target.value || null })} />
      </div>
    </div>
  );
  /** A section's own title; empty for the name of its group. */
  const sectionField = (group: string) => (
    <Field key={group} label={t('books.design.sectionTitle', { name: sectionTitle({ ...design, sectionTitles: {} }, group, t) })} htmlFor={`book-section-${group}`}>
      <input id={`book-section-${group}`} className={input} maxLength={200} placeholder={sectionTitle({ ...design, sectionTitles: {} }, group, t)}
        value={design.sectionTitles?.[group] ?? ''} onChange={e => setDesign({ sectionTitles: { ...design.sectionTitles, [group]: e.target.value } })} />
    </Field>
  );

  return (
    <div className="space-y-6">
      <PageTitleRow
        nested
        title={isNew ? t('books.new') : draft.title || t('books.title')}
        isDark={isDark}
        back={back}
        showStats={false}
        stats={[]}
      />
      <div className={`lg:sticky lg:top-(--nav-h) z-30 flex flex-wrap items-center gap-3 rounded-2xl border px-3 py-2 backdrop-blur-xl ${isDark ? 'border-slate-800 bg-slate-950/85' : 'border-slate-200 bg-white/85'}`}>
        {draft.objectIds.length > 0 ? (
          <div role="group" aria-label={t('books.design.scope')} className={`${segmentGroup(isDark)} max-w-full`}>
            <button type="button" aria-pressed={scope === 'book'} className={segment(isDark, scope === 'book')} onClick={() => setScope('book')}>{t('books.design.wholeBook')}</button>
            <button type="button" aria-pressed={scope === 'page'} className={`${segment(isDark, scope === 'page')} min-w-0`} onClick={() => setScope('page')}>
              <span className="truncate">{t('books.design.thisPage', { page: pageLabel })}</span>
            </button>
          </div>
        ) : <span className={`text-sm ${quiet}`}>{t('books.objects', { count: draft.objectIds.length })}</span>}
        {save.isError && <p role="alert" className="text-sm text-red-500">{t('books.saveFailed')}</p>}
        <div className="ml-auto flex flex-wrap gap-2">
          {isAdmin && (
            <Button variant="secondary" onClick={() => save.mutate()} disabled={save.isPending || (!dirty && !isNew)}>
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {t('books.save')}
            </Button>
          )}
          <Tip text={draft.objectIds.length === 0 ? t('books.printNeedsObject') : null} focusable={draft.objectIds.length === 0} below className="inline-flex rounded-xl">
            <Button onClick={() => saveAndPrint()} disabled={save.isPending || draft.objectIds.length === 0 || (isNew && !isAdmin)}>
              <Printer className="h-4 w-4" />
              {t('books.print')}
            </Button>
          </Tip>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,21rem)] xl:grid-cols-[minmax(0,1fr)_28rem] 2xl:grid-cols-[minmax(0,1fr)_32rem]">
        <div className="min-w-0 space-y-4">
          {scope === 'page' && draft.objectIds.length > 0 ? (
            <section className={panel} aria-labelledby="book-this-page" data-page-editor={page}>
              <h3 id="book-this-page" className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{pageLabel}</h3>
              {!piece ? (
                <CoverEditor design={design} content={content} onDesign={setDesign} />
              ) : piece.kind === 'section' ? (
                sectionField(piece.group)
              ) : 'objectId' in piece && piece.objectId ? (
                <>
                  <p className={helper}>{t('books.design.objectOnly')}</p>
                  <ObjectPageEditor objectId={piece.objectId} draft={draft} design={design} content={content} onChange={edit} />
                </>
              ) : (piece.kind === 'front' || piece.kind === 'back') && (
                piece.page === 'title' ? nameFields
                  : fields(piece.page as BookDesign['front'][number]) ?? <p className={`text-sm ${quiet}`}>{t('books.design.nothingToSet')}</p>
              )}
            </section>
          ) : (
          <>
          {/* 1. The paper and its color, first so the preview shows the chosen tone straight away. */}
          <BookStep id="paper" n={1} title={t('books.steps.paper')} summary={summaries.paper} open={openStep === 'paper'} onToggle={() => toggleStep('paper')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className={subpanel}>
                <h4 className={subheading}>{t('books.design.pageGroup')}</h4>
                <Field label={to('objectStory.options.paper')} htmlFor="book-paper">
                  <Select id="book-paper" value={draft.paper} onChange={e => edit({ paper: e.target.value as Draft['paper'] })}>
                    {PAPERS.map(p => <option key={p.id} value={p.id}>{to(`objectStory.paper.${p.id}`)}</option>)}
                  </Select>
                </Field>
                <Field label={t('books.design.margins')} htmlFor="book-margins">
                  <Select id="book-margins" value={design.margins} onChange={e => { setMarginsTouched(true); setDesign({ margins: e.target.value as BookDesign['margins'] }); }}>
                    {BOOK_MARGINS.map(m => <option key={m} value={m}>{t(`books.margins.${m}`)}</option>)}
                  </Select>
                </Field>
              </div>
              <div className={subpanel}>
                <h4 className={subheading}>{t('books.design.colorGroup')}</h4>
                <Field label={t('books.design.pageColor')} htmlFor="book-tone">
                  <Select id="book-tone" value={draft.tone} onChange={e => { setToneTouched(true); edit({ tone: e.target.value as Draft['tone'] }); }}>
                    <option value="light">{to('objectStory.tone.light')}</option>
                    <option value="dark">{to('objectStory.tone.dark')}</option>
                  </Select>
                </Field>
                {draft.tone === 'dark' && <Checkbox checked={design.tint} onChange={tint => setDesign({ tint })}>{t('books.design.tint')}</Checkbox>}
              </div>
            </div>
          </BookStep>

          {/* 2. What is in it: everything else (the cover, the order) comes from these. */}
          <BookStep id="objects" n={2} title={t('books.steps.objects')} summary={summaries.objects} open={openStep === 'objects'} onToggle={() => toggleStep('objects')}>
            <ObjectPicker objects={pickable} onPick={oid => { setAdded(null); add([oid]); }} />

            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <AddSeveralMenu
                years={years}
                pending={addCatalog.isPending}
                onAll={() => addSeveral((objects.data ?? []).map(o => o.id))}
                onCatalog={catalog => addCatalog.mutate(catalog)}
                onYear={year => addSeveral(objectsOfYear(observations.data ?? [], year))}
              />
              <p role="status" className={`text-sm empty:hidden ${quiet}`}>
                {added === null ? '' : added > 0 ? t('books.added', { count: added }) : t('books.nothingNew')}
              </p>
              {addCatalog.isError && <p role="alert" className="text-sm text-red-500">{t('books.catalogFailed')}</p>}
              {draft.objectIds.length > 0 && (
                <Button variant="ghost" className="ml-auto" onClick={() => setClearing(true)}>{t('books.clear')}</Button>
              )}
            </div>

            {draft.order !== 'manual' && draft.objectIds.length > 1 && <p className={helper}>{t('books.sortedOnPrint')}</p>}
            {draft.objectIds.length === 0 ? (
              <p className={`text-sm ${quiet}`}>{t('books.noObjects')}</p>
            ) : (
              <BookObjectTiles
                objectIds={draft.objectIds}
                byId={byId}
                coverObjectId={draft.coverObjectId}
                onCover={oid => edit({ coverObjectId: oid, coverImageId: null, design: { ...design, coverFrame: null } })}
                onMove={move}
                onRemove={removeAt}
                print={{ paper, design, pictureOf: oid => content.pictures.get(oid)?.main ?? null, stateOf: content.pictureState }}
              />
            )}
          </BookStep>

          {/* 3. Its name, on the cover as it is typed. */}
          <BookStep id="name" n={3} title={t('books.steps.name')} summary={summaries.name} open={openStep === 'name'} onToggle={() => toggleStep('name')}>
            {nameFields}
          </BookStep>

          {/* 4. Its style, what sets the choices below and the page color. */}
          <BookStep id="look" n={4} title={t('books.steps.look')} summary={summaries.look} open={openStep === 'look'} onToggle={() => toggleStep('look')}>
            <StylePicker value={design.style} onPick={style => {
              const next = withStyle(design, style);
              edit({
                design: {
                  ...next,
                  ...(marginsTouched ? { margins: design.margins } : {}),
                  ...(pagesTouched ? { front: design.front, back: design.back } : {}),
                },
                tone: toneTouched ? draft.tone : styleTone(style),
              });
            }} />
            <p className={helper}>{t('books.design.styleHint')}</p>
          </BookStep>

          {/* 5. What every object's pages show. One object's can differ, under "This page". */}
          <BookStep id="every" n={5} title={t('books.design.everyObject')} summary={summaries.every} open={openStep === 'every'} onToggle={() => toggleStep('every')}>
            <LookFields id="book" look={design.look} own={null} collapsible onChange={patch => setDesign({ look: { ...design.look, ...patch } })} />
            {changed.length > 0 && <p className={helper}>{t('books.design.differs', { list: changed.map(content.nameOf).join(', ') })}</p>}
          </BookStep>

          {/* 6. How the objects are ordered and grouped. */}
          <BookStep id="order" n={6} title={t('books.design.bookOrder')} summary={summaries.order} open={openStep === 'order'} onToggle={() => toggleStep('order')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('books.fields.order')} htmlFor="book-order">
                <Select id="book-order" value={draft.order} onChange={e => edit({ order: e.target.value as Draft['order'] })}>
                  {BOOK_ORDERS.map(o => <option key={o} value={o}>{t(`books.order.${o}`)}</option>)}
                </Select>
              </Field>
              <Field label={t('books.design.sections')} htmlFor="book-sections" hint={design.sections === 'none' ? null : t('books.design.sectionsHint')}>
                <Select id="book-sections" value={design.sections} onChange={e => setDesign({ sections: e.target.value as BookDesign['sections'] })}>
                  {BOOK_SECTIONS.map(o => <option key={o} value={o}>{t(`books.sections.${o}`)}</option>)}
                </Select>
              </Field>
            </div>
            {groups.length > 0 && <div className="grid gap-4 sm:grid-cols-2">{groups.map(sectionField)}</div>}
          </BookStep>

          {/* 7. The pages round the objects. */}
          <BookStep id="pages" n={7} title={t('books.steps.pages')} summary={summaries.pages} open={openStep === 'pages'} onToggle={() => toggleStep('pages')}>
            <PageList label={t('books.design.before')} all={BOOK_FRONT_PAGES} value={design.front} onChange={front => { setPagesTouched(true); setDesign({ front }); }} words={wordOf} more={fields} />
            <PageList label={t('books.design.after')} all={BOOK_BACK_PAGES} value={backShown} onChange={setBack} words={wordOf} more={fields} />
          </BookStep>
          </>
          )}
        </div>

        {/* The cover as it will print, kept in view beside the steps. After them in the page for the keyboard and a screen reader, first on a phone. */}
        <aside className="order-first min-w-0 space-y-3 lg:sticky lg:top-[calc(var(--nav-h)+4rem)] lg:order-none lg:max-h-[calc(100vh-9rem-var(--safe-top))] lg:overflow-y-auto">
          <PreviewBox paper={paper} onEnlarge={draft.objectIds.length > 0 ? () => setReviewing(true) : undefined}>
            {pageView}
          </PreviewBox>
          <div className="flex justify-center">
            <button type="button" aria-pressed={guides} onClick={() => setGuides(g => !g)}
              className={`rounded-lg px-2 py-1 text-xs font-medium ${guides ? (isDark ? 'bg-slate-800 text-slate-100' : 'bg-slate-100 text-slate-900') : quiet}`}>
              {t('books.preview.guides')}
            </button>
          </div>
          {draft.objectIds.length > 0 && (
            <p className={`text-center text-sm ${quiet}`}>
              {[t('books.objects', { count: draft.objectIds.length }), to(`objectStory.paper.${paper.id}`)].join(' · ')}
            </p>
          )}
          {draft.objectIds.length > 0 && stripView}
          {page === 'cover' && <BookCoverPictures pictures={content.coverPictures} picture={coverPicture} onPickPicture={pid => edit({ coverImageId: pid, design: { ...design, coverFrame: null } })} />}
          {page === 'cover' && softCover !== null && softCover < BOOK_SOFT_DPI && (
            <p data-soft-cover className={`text-center text-xs ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
              {t('books.resolution.cover', { dpi: softCover })}
            </p>
          )}
          {draft.objectIds.length === 0
            ? <p className={`text-center ${helper}`}>{t('books.fields.coverNeedsObject')}</p>
            : !draft.coverObjectId && <p className={`text-center ${helper}`}>{t('books.preview.noCover')}</p>}
        </aside>
      </div>
      {reviewing && draft.objectIds.length > 0 && (
        <BookReviewModal onClose={() => setReviewing(false)} onStep={stepPage}>
          <PreviewBox paper={paper} large>{pageView}</PreviewBox>
          {stripView}
        </BookReviewModal>
      )}
      {clearing && (
        <ConfirmModal
          title={t('books.clear')}
          message={t('books.clearConfirm', { count: draft.objectIds.length })}
          confirmLabel={t('books.clear')}
          onCancel={() => setClearing(false)}
          onConfirm={() => { setClearing(false); setAdded(null); edit({ objectIds: [], coverObjectId: null, coverImageId: null }); }}
        />
      )}
      {guard.asking && (
        <ConfirmModal
          title={t('books.leaveTitle')}
          message={t('books.leaveMessage')}
          confirmLabel={t('books.leave')}
          onCancel={guard.stay}
          onConfirm={guard.leave}
        />
      )}
      {editingPage && editingWords && (
        <TextEditModal
          title={editingWords.label}
          initial={editingWords.value}
          hint={t('books.design.emptyPage')}
          maxLength={editingWords.maxLength}
          rows={editingWords.rows}
          saveLabel={t('books.save')}
          onCancel={() => setEditingPage(null)}
          onSave={text => {
            const value = text.trim() ? text : null;
            if (value !== (editingWords.value || null)) editingWords.save(value);
            setEditingPage(null);
          }}
        />
      )}
    </div>
  );
}

/** One numbered step of the editor: its header folds the step open and shut and keeps a summary when closed. */
function BookStep({ id, n, title, summary, open, onToggle, action, children }: {
  id: StepId; n: number; title: string; summary: string; open: boolean; onToggle: () => void; action?: ReactNode; children: ReactNode;
}) {
  const { isDark } = useTheme();
  const headingId = `book-step-${id}`;
  const bodyId = `book-step-${id}-body`;
  return (
    <section className={`space-y-4 rounded-2xl border p-5 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`} aria-labelledby={headingId}>
      <div className="flex min-w-0 items-center gap-3">
        <h3 id={headingId} className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={onToggle}
            className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-xl text-left"
          >
            <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-sm font-semibold tabular-nums ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>{n}</span>
            <span className="min-w-0 flex-1">
              <span className={`block font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{title}</span>
              <span className={`mt-0.5 block truncate text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`} title={summary}>{summary}</span>
            </span>
            <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
        </h3>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div id={bodyId} hidden={!open} className="space-y-4">{children}</div>
    </section>
  );
}
