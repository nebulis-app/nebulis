import { useMemo, useState, type ReactNode } from 'react';
import { Checkbox } from '../components/ui/Checkbox';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Printer, Save } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { PageTitleRow } from '../components/ui/PageTitleRow';
import { Button } from '../components/ui/Button';
import { Select } from '../components/ui/Select';
import { Tip } from '../components/ui/Tip';
import { ConfirmModal } from '../components/ConfirmModal';
import { ObjectPicker } from '../components/books/ObjectPicker';
import { AddSeveralMenu } from '../components/books/AddSeveralMenu';
import { BookCoverPictures, BookCoverPreview } from '../components/books/BookCoverPreview';
import { BookPagePreview } from '../components/books/BookPagePreview';
import { BookReviewModal } from '../components/books/BookReviewModal';
import { PreviewBox } from '../components/books/PreviewBox';
import { BookObjectTiles } from '../components/books/BookObjectTiles';
import { BookPageStrip } from '../components/books/BookPageStrip';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { getHelperClass, getInputClass, getLabelClass } from '../components/ui/formClasses';
import {
  BOOK_INDEXES, BOOK_ORDERS, BOOKS_QUERY_KEY, createBook, getBook, updateBook, type Book, type BookBody,
} from '../lib/api/books';
import { getLibraryFileThumbnailUrl, getLibraryObjects } from '../lib/api/library';
import { listAlbums } from '../lib/api/shares';
import { getObservations } from '../lib/api/observations';
import { listTelescopes } from '../lib/api/telescopes';
import { getCatalogProgress } from '../lib/api/catalogs';
import { PAPERS, STORY_PARTS, pickStoryPicture } from '../lib/objectStory';
import { useStoryPictures } from '../hooks/useStoryPictures';
import { usePictureSize } from '../hooks/usePictureSize';
import { BOOKS_HREF, BOOK_SOFT_DPI, appendIds, bookFacts, coverPictureDpi, bookPartKeys, firstNights, nightYears, orderBookObjects, objectsOfYear, bookStartState, parseBookStart, type BookStart } from '../lib/book';

type Draft = Omit<Book, 'id' | 'createdAt' | 'updatedAt'>;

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
  tone: 'light',
  // As the server's default: the night-by-night Moon and weather is off until asked for.
  parts: STORY_PARTS.filter(p => p !== 'conditions'),
  albumId: null,
  objectImageIds: {},
  picturesPerObject: 1,
  objectPictureIds: {},
  pictureLayout: 'stacked',
  chapterLayout: 'picture',
};

/** "Pictures per object" in the print options: the main one only, up to a few, or all (0). */
const PICTURES_PER_OBJECT = [1, 2, 3, 4, 6, 12, 0];

/**
 * Makes or changes a book of objects: its title and cover, an optional introduction, the objects in it (picked one by
 * one, or a whole catalog, year or library at once), their order and how it prints. Saved on the server, so it can be
 * printed again after new nights (pages/print/BookPrint.tsx).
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
  // Keyed by the saved version, so the form starts again from what the server holds after each save.
  // A new book may start with objects picked elsewhere (a catalog board, an object's menu): see lib/book.ts newBookHref.
  const start = isNew ? { ...parseBookStart(params), ...bookStartState(location.state) } : null;
  return <BookForm key={saved.data?.updatedAt ?? 'new'} id={id} saved={saved.data ?? null} start={start} />;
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
  };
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

  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 5 * 60 * 1000 });
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });
  const telescopes = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });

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
    };
  });
  const [dirty, setDirty] = useState(false);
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

  const { pictures: coverChoices, isLoading: coverLoading } = useStoryPictures(draft.coverObjectId);
  // The same picture the printed cover takes (pages/print/BookPrint.tsx).
  const coverObject = draft.coverObjectId ? byId.get(draft.coverObjectId) : undefined;
  const coverPicture = coverObject ? pickStoryPicture(coverChoices, coverObject.galleryImage, draft.coverImageId) : null;
  const paper = PAPERS.find(p => p.id === draft.paper) ?? PAPERS[0];
  const coverSize = usePictureSize(coverPicture);
  const coverDpi = coverSize ? coverPictureDpi(coverSize, paper) : null;
  const [showIntro, setShowIntro] = useState(() => !!draft.introduction);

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
  // The chapters in the order they will print, for the page strip.
  const chapters = useMemo(
    () => orderBookObjects(draft.objectIds, objects.data ?? [], draft.order, firstNights(observations.data ?? [])),
    [draft.objectIds, objects.data, draft.order, observations.data],
  );
  // The page shown in the preview. One that is gone (its object removed, the introduction emptied) falls back to the cover.
  const [shown, setShown] = useState('cover');
  const hasIntro = !!draft.introduction?.trim();
  const hasIndex = draft.index !== 'none';
  const parts = bookPartKeys(chapters.map(c => c.id), hasIntro, hasIndex);
  const page = parts.includes(shown) ? shown : 'cover';
  const facts = bookFacts(draft.objectIds, observations.data ?? []);
  const scopeNames = facts.telescopeIds.map(id => telescopes.data?.find(s => s.id === id)?.name).filter((n): n is string => !!n);
  const pageLabel = page === 'title' ? t('books.pages.title') : page === 'colophon' ? t('books.ends.about') : page === 'contents' ? t('books.contents') : page === 'intro' ? t('books.introduction') : page === 'index' ? t('books.index')
    : chapters.find(c => c.id === page)?.name ?? t('books.pages.cover');

  const pageView = page === 'cover' ? (
    <BookCoverPreview
      title={draft.title.trim() || t('books.defaultTitle')}
      subtitle={draft.subtitle}
      tone={draft.tone}
      paper={paper}
      objectName={coverObject?.name ?? null}
      picture={coverPicture}
      loading={coverLoading}
    />
  ) : (
    <BookPagePreview part={page} paper={paper} book={{ ...draft, title: draft.title.trim() || t('books.defaultTitle') }} chapters={chapters} label={pageLabel} facts={facts} telescopes={scopeNames} />
  );
  const stripView = (
    <BookPageStrip
      tone={draft.tone}
      paper={paper}
      coverSrc={coverPicture ? (coverPicture.kind === 'stack' ? getLibraryFileThumbnailUrl(coverPicture.path, 200, 200) : coverPicture.url) : null}
      chapters={chapters}
      hasIntro={hasIntro}
      hasIndex={hasIndex}
      chapterPicture={draft.parts.includes('picture')}
      current={page}
      onSelect={setShown}
      onOpenFull={canOpen ? saveAndPrint : null}
    />
  );
  const stepPage = (by: -1 | 1) => { const next = parts[parts.indexOf(page) + by]; if (next) setShown(next); };
  const [reviewing, setReviewing] = useState(false);

  return (
    <div className="space-y-6">
      <PageTitleRow
        nested
        title={isNew ? t('books.new') : draft.title || t('books.title')}
        isDark={isDark}
        back={back}
        showStats={false}
        stats={[]}
        actions={(
          <div className="flex flex-wrap gap-2">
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
        )}
      />
      {save.isError && <p role="alert" className="text-sm text-red-500">{t('books.saveFailed')}</p>}
      {addCatalog.isError && <p role="alert" className="text-sm text-red-500">{t('books.catalogFailed')}</p>}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,20rem)] xl:grid-cols-[minmax(0,1fr)_25rem]">
        <div className="min-w-0 space-y-6">
          {/* 1. What is in it: everything else (the cover, the order) comes from these. */}
          <section className={panel} aria-labelledby="book-step-objects">
            <StepHeading n={1} id="book-step-objects" isDark={isDark}
              note={draft.objectIds.length > 0 ? t('books.objects', { count: draft.objectIds.length }) : null}
              action={draft.objectIds.length > 0 ? <Button variant="ghost" onClick={() => setClearing(true)}>{t('books.clear')}</Button> : null}
            >
              {t('books.steps.objects')}
            </StepHeading>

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
            </div>

            {draft.order !== 'manual' && draft.objectIds.length > 1 && <p className={helper}>{t('books.sortedOnPrint')}</p>}
            {draft.objectIds.length === 0 ? (
              <p className={`text-sm ${quiet}`}>{t('books.noObjects')}</p>
            ) : (
              <BookObjectTiles
                objectIds={draft.objectIds}
                byId={byId}
                coverObjectId={draft.coverObjectId}
                onCover={oid => edit({ coverObjectId: oid, coverImageId: null })}
                onMove={move}
                onRemove={removeAt}
                print={draft.parts.includes('picture') ? { paper, layout: draft.chapterLayout, pictureIds: draft.objectImageIds } : null}
              />
            )}
          </section>

          {/* 2. Its name, on the cover as it is typed. The introduction is optional, so it waits behind a button. */}
          <section className={panel} aria-labelledby="book-step-name">
            <StepHeading n={2} id="book-step-name" isDark={isDark}>{t('books.steps.name')}</StepHeading>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className={label} htmlFor="book-title">{t('books.fields.title')}</label>
                <input id="book-title" className={input} value={draft.title} maxLength={200} onChange={e => edit({ title: e.target.value })} />
              </div>
              <div>
                <label className={label} htmlFor="book-subtitle">{t('books.fields.subtitle')}</label>
                <input id="book-subtitle" className={input} value={draft.subtitle ?? ''} maxLength={300} onChange={e => edit({ subtitle: e.target.value || null })} />
              </div>
            </div>
            {showIntro ? (
              <div>
                <label className={label} htmlFor="book-intro">{t('books.fields.introduction')}</label>
                <textarea id="book-intro" rows={6} className={input} autoFocus={!draft.introduction} value={draft.introduction ?? ''} maxLength={20000} onChange={e => edit({ introduction: e.target.value || null })} />
                <p className={helper}>{t('books.fields.introductionHint')}</p>
              </div>
            ) : (
              <Button variant="ghost" className="-ml-3" onClick={() => setShowIntro(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('books.addIntroduction')}
              </Button>
            )}
          </section>

          {/* 3. How it prints. */}
          <section className={panel} aria-labelledby="book-step-print">
            <StepHeading n={3} id="book-step-print" isDark={isDark}>{t('books.steps.print')}</StepHeading>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className={label} htmlFor="book-order">{t('books.fields.order')}</label>
                <Select id="book-order" value={draft.order} onChange={e => edit({ order: e.target.value as Draft['order'] })}>
                  {BOOK_ORDERS.map(o => <option key={o} value={o}>{t(`books.order.${o}`)}</option>)}
                </Select>
              </div>
              <div>
                <label className={label} htmlFor="book-index">{t('books.fields.index')}</label>
                <Select id="book-index" value={draft.index} onChange={e => edit({ index: e.target.value as Draft['index'] })}>
                  {BOOK_INDEXES.map(o => <option key={o} value={o}>{t(`books.indexBy.${o}`)}</option>)}
                </Select>
              </div>
              <div>
                <label className={label} htmlFor="book-paper">{to('objectStory.options.paper')}</label>
                <Select id="book-paper" value={draft.paper} onChange={e => edit({ paper: e.target.value as Draft['paper'] })}>
                  {PAPERS.map(p => <option key={p.id} value={p.id}>{to(`objectStory.paper.${p.id}`)}</option>)}
                </Select>
              </div>
              <div>
                <label className={label} htmlFor="book-tone">{to('objectStory.options.tone')}</label>
                <Select id="book-tone" value={draft.tone} onChange={e => edit({ tone: e.target.value as Draft['tone'] })}>
                  <option value="light">{to('objectStory.tone.light')}</option>
                  <option value="dark">{to('objectStory.tone.dark')}</option>
                </Select>
              </div>
            </div>
            {draft.parts.includes('picture') && (
              <div>
                <label className={label} htmlFor="book-chapter-layout">{t('books.fields.chapterLayout')}</label>
                <Select id="book-chapter-layout" value={draft.chapterLayout} onChange={e => edit({ chapterLayout: e.target.value as Draft['chapterLayout'] })}>
                  <option value="picture">{t('books.chapterLayout.picture')}</option>
                  <option value="detailed">{t('books.chapterLayout.detailed')}</option>
                </Select>
                <p className={helper}>{t(`books.chapterLayout.${draft.chapterLayout}Hint`)}</p>
              </div>
            )}
            {draft.parts.includes('picture') && (
              <div>
                <label className={label} htmlFor="book-pictures">{t('books.fields.picturesPerObject')}</label>
                <Select id="book-pictures" value={String(draft.picturesPerObject)} onChange={e => edit({ picturesPerObject: Number(e.target.value) })}>
                  {PICTURES_PER_OBJECT.map(n => (
                    <option key={n} value={n}>{n === 0 ? t('books.picturesPer.all') : n === 1 ? t('books.picturesPer.one') : t('books.picturesPer.upTo', { n })}</option>
                  ))}
                </Select>
                {draft.picturesPerObject !== 1 && (
                  <p className={helper}>{t(Object.keys(draft.objectPictureIds).length ? 'books.picturesPer.hintAlbum' : 'books.picturesPer.hint')}</p>
                )}
              </div>
            )}
            {draft.parts.includes('picture') && draft.picturesPerObject !== 1 && (
              <div>
                <label className={label} htmlFor="book-picture-layout">{t('books.fields.pictureLayout')}</label>
                <Select id="book-picture-layout" value={draft.pictureLayout} onChange={e => edit({ pictureLayout: e.target.value as Draft['pictureLayout'] })}>
                  <option value="stacked">{t('books.pictureLayout.stacked')}</option>
                  <option value="mosaic">{t('books.pictureLayout.mosaic')}</option>
                </Select>
                <p className={helper}>{t(`books.pictureLayout.${draft.pictureLayout}Hint`)}</p>
              </div>
            )}
            <fieldset>
              <legend className={label}>{t('books.fields.parts')}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {STORY_PARTS.map(p => (
                  <Checkbox
                    key={p}
                    className="!min-h-0 !gap-1.5"
                    checked={draft.parts.includes(p)}
                    onChange={on => edit({ parts: on ? STORY_PARTS.filter(x => x === p || draft.parts.includes(x)) : draft.parts.filter(x => x !== p) })}
                  >
                    {to(`objectStory.parts.${p}`)}
                  </Checkbox>
                ))}
              </div>
            </fieldset>
          </section>
        </div>

        {/* The cover as it will print, kept in view beside the steps. After them in the page for the keyboard and a screen reader, first on a phone. */}
        <aside className="order-first min-w-0 space-y-3 lg:order-none lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
          <PreviewBox paper={paper} onEnlarge={draft.objectIds.length > 0 ? () => setReviewing(true) : undefined}>
            {pageView}
          </PreviewBox>
          {draft.objectIds.length > 0 && (
            <p className={`text-center text-sm ${quiet}`}>
              {[t('books.objects', { count: draft.objectIds.length }), to(`objectStory.paper.${paper.id}`)].join(' · ')}
            </p>
          )}
          {draft.objectIds.length > 0 && stripView}
          {page === 'cover' && <BookCoverPictures pictures={coverChoices} picture={coverPicture} onPickPicture={pid => edit({ coverImageId: pid })} />}
          {page === 'cover' && coverDpi !== null && coverDpi < BOOK_SOFT_DPI && (
            <p data-soft-cover className={`text-center text-xs ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
              {t('books.resolution.cover', { dpi: coverDpi })}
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
    </div>
  );
}

/** A numbered step of the editor: the number, the heading, an optional quiet note (a count) and an action at the end. */
function StepHeading({ n, id, isDark, note, action, children }: {
  n: number; id: string; isDark: boolean; note?: string | null; action?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="flex min-h-10 items-center gap-3">
      <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-sm font-semibold tabular-nums ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>{n}</span>
      <h3 id={id} className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{children}</h3>
      {note && <span className={`hidden text-sm tabular-nums sm:inline ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{note}</span>}
      {action && <div className="ml-auto">{action}</div>}
    </div>
  );
}
