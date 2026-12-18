import { useMemo, useState } from 'react';
import { Checkbox } from '../components/ui/Checkbox';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Loader2, Printer, Save, X } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { PageTitleRow } from '../components/ui/PageTitleRow';
import { Button } from '../components/ui/Button';
import { Select } from '../components/ui/Select';
import { Tip } from '../components/ui/Tip';
import { ConfirmModal } from '../components/ConfirmModal';
import { ObjectPicker } from '../components/books/ObjectPicker';
import { AddSeveralMenu } from '../components/books/AddSeveralMenu';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { getHelperClass, getInputClass, getLabelClass } from '../components/ui/formClasses';
import {
  BOOK_INDEXES, BOOK_ORDERS, BOOKS_QUERY_KEY, createBook, getBook, updateBook, type Book, type BookBody,
} from '../lib/api/books';
import { getLibraryObjects } from '../lib/api/library';
import { listAlbums } from '../lib/api/shares';
import { getObservations } from '../lib/api/observations';
import { getCatalogProgress } from '../lib/api/catalogs';
import { PAPERS, STORY_PARTS, pictureChoices } from '../lib/objectStory';
import { useStoryPictures } from '../hooks/useStoryPictures';
import { BOOKS_HREF, appendIds, nightYears, objectsOfYear, bookStartState, parseBookStart, type BookStart } from '../lib/book';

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
  parts: [...STORY_PARTS],
  albumId: null,
  objectImageIds: {},
  picturesPerObject: 1,
  objectPictureIds: {},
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
  const heading = `font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`;

  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 5 * 60 * 1000 });
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });

  const [draft, setDraft] = useState<Draft>(() => {
    if (saved) return draftOf(saved);
    // Ids no longer in the library are dropped, and the cover with them.
    const known = new Set((objects.data ?? []).map(o => o.id));
    const objectIds = (start?.objectIds ?? []).filter(i => known.has(i));
    const cover = start?.coverObjectId && objectIds.includes(start.coverObjectId) ? start.coverObjectId : null;
    return {
      ...EMPTY,
      title: start?.title ?? t('books.defaultTitle'),
      subtitle: start?.subtitle ?? null,
      objectIds,
      order: start?.order ?? EMPTY.order,
      coverObjectId: cover,
      coverImageId: cover ? start?.coverImageId ?? null : null,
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
  const add = (ids: string[]) => edit({ objectIds: appendIds(draft.objectIds, ids.filter(i => byId.has(i))) });
  // What the last "Add several" did, said next to the button: it can add a hundred objects or none.
  const [added, setAdded] = useState<number | null>(null);
  const addSeveral = (ids: string[]) => {
    const next = appendIds(draft.objectIds, ids.filter(i => byId.has(i)));
    setAdded(next.length - draft.objectIds.length);
    if (next.length > draft.objectIds.length) edit({ objectIds: next });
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

  const { pictures: coverChoices } = useStoryPictures(draft.coverObjectId);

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
  const print = (book: Book) => navigate(`/print/book/${encodeURIComponent(book.id)}`);
  // Only an admin can save, so anyone else prints the book as it is saved. A failed save stays here and says so.
  const saveAndPrint = () => {
    if (isAdmin && (dirty || isNew)) save.mutate(undefined, { onSuccess: print });
    else if (saved) print(saved);
  };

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
              <Button onClick={saveAndPrint} disabled={save.isPending || draft.objectIds.length === 0 || (isNew && !isAdmin)}>
                <Printer className="h-4 w-4" />
                {t('books.print')}
              </Button>
            </Tip>
          </div>
        )}
      />
      {save.isError && <p role="alert" className="text-sm text-red-500">{t('books.saveFailed')}</p>}
      {addCatalog.isError && <p role="alert" className="text-sm text-red-500">{t('books.catalogFailed')}</p>}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <section className={panel}>
            <h3 className={heading}>{t('books.sections.details')}</h3>
            <div>
              <label className={label} htmlFor="book-title">{t('books.fields.title')}</label>
              <input id="book-title" className={input} value={draft.title} maxLength={200} onChange={e => edit({ title: e.target.value })} />
            </div>
            <div>
              <label className={label} htmlFor="book-subtitle">{t('books.fields.subtitle')}</label>
              <input id="book-subtitle" className={input} value={draft.subtitle ?? ''} maxLength={300} onChange={e => edit({ subtitle: e.target.value || null })} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className={label} htmlFor="book-cover">{t('books.fields.cover')}</label>
                <Select id="book-cover" value={draft.coverObjectId ?? ''} onChange={e => edit({ coverObjectId: e.target.value || null, coverImageId: null })}>
                  <option value="">{t('books.fields.coverNone')}</option>
                  {draft.objectIds.map(oid => byId.get(oid)).filter(Boolean).map(o => <option key={o!.id} value={o!.id}>{o!.name}</option>)}
                </Select>
              </div>
              {draft.coverObjectId && coverChoices.length > 1 && (
                <div>
                  <label className={label} htmlFor="book-cover-picture">{t('books.fields.coverPicture')}</label>
                  <Select id="book-cover-picture" value={draft.coverImageId ?? ''} onChange={e => edit({ coverImageId: e.target.value || null })}>
                    <option value="">{t('books.fields.coverDefault')}</option>
                    {pictureChoices(coverChoices, when => to('objectStory.stackPicture', { when })).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </Select>
                </div>
              )}
            </div>
            <div>
              <label className={label} htmlFor="book-intro">{t('books.fields.introduction')}</label>
              <textarea id="book-intro" rows={6} className={input} value={draft.introduction ?? ''} maxLength={20000} onChange={e => edit({ introduction: e.target.value || null })} />
              <p className={helper}>{t('books.fields.introductionHint')}</p>
            </div>
          </section>

          <section className={panel}>
            <h3 className={heading}>{t('books.sections.print')}</h3>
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

        {/* Choosing the objects is the main job, so on a phone it comes before the print options. */}
        <section className={`${panel} order-first lg:order-none`}>
          <div className="flex min-h-10 items-center justify-between gap-2">
            <h3 className={heading}>{t('books.fields.objects', { count: draft.objectIds.length })}</h3>
            {draft.objectIds.length > 0 && (
              <Button variant="ghost" onClick={() => setClearing(true)}>{t('books.clear')}</Button>
            )}
          </div>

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
            <ol className="space-y-1">
              {draft.objectIds.map((oid, i) => {
                const o = byId.get(oid);
                return (
                  <li key={oid} className={`flex items-center gap-2 rounded-xl pl-2 text-sm ${isDark ? 'bg-slate-800/60' : 'bg-slate-50'}`}>
                    <span className={`w-6 text-right tabular-nums ${quiet}`}>{i + 1}</span>
                    <span className={`min-w-0 flex-1 break-words py-1 sm:truncate ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                      {o?.name ?? oid} <span className={quiet}>{o && o.catalogId !== o.name ? o.catalogId : ''}</span>
                      {!o && <span className={quiet}> · {t('books.missing')}</span>}
                    </span>
                    <div className="flex shrink-0">
                      <Button variant="ghost" className="w-10 !px-0" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('books.moveUp', { name: o?.name ?? oid })}><ArrowUp className="h-4 w-4" aria-hidden="true" /></Button>
                      <Button variant="ghost" className="w-10 !px-0" disabled={i === draft.objectIds.length - 1} onClick={() => move(i, 1)} aria-label={t('books.moveDown', { name: o?.name ?? oid })}><ArrowDown className="h-4 w-4" aria-hidden="true" /></Button>
                      <Button variant="ghost" className="w-10 !px-0" onClick={() => removeAt(oid)} aria-label={t('books.remove', { name: o?.name ?? oid })}><X className="h-4 w-4" aria-hidden="true" /></Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>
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
