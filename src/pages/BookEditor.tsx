import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Loader2, Plus, Printer, Save, X } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { PageTitleRow } from '../components/ui/PageTitleRow';
import { Button } from '../components/ui/Button';
import { Select } from '../components/ui/Select';
import { getHelperClass, getInputClass, getLabelClass } from '../components/ui/formClasses';
import {
  BOOK_INDEXES, BOOK_ORDERS, BOOKS_QUERY_KEY, createBook, getBook, updateBook, type Book, type BookBody,
} from '../lib/api/books';
import { getAllProcessedImagesForObject, getLibraryObjects } from '../lib/api/library';
import { getObservations } from '../lib/api/observations';
import { getCatalogProgress } from '../lib/api/catalogs';
import { CATALOG_LIST } from '../lib/catalogMeta';
import { PAPERS, STORY_PARTS, nightLabel, printableImages } from '../lib/objectStory';
import { appendIds, nightYears, objectsOfYear, parseBookStart, type BookStart } from '../lib/book';
import { formatDate } from '../lib/formatLocale';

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
};

/** How many matches the object search lists at once. */
const SEARCH_LIMIT = 8;

/**
 * Makes or changes a book of objects: its title and cover, an optional introduction, the objects in it (picked one by
 * one, or a whole catalog, year or library at once), their order and how it prints. Saved on the server, so it can be
 * printed again after new nights (pages/print/BookPrint.tsx).
 */
export function BookEditor() {
  const { id = 'new' } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const isNew = id === 'new';
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const saved = useQuery({ queryKey: ['book', id], queryFn: () => getBook(id), enabled: !isNew, retry: false });
  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 5 * 60 * 1000 });

  if (!isNew && saved.isError) {
    return (
      <div className="space-y-4">
        <PageTitleRow title={t('books.title')} isDark={isDark} back={{ to: '/catalogs/books', label: t('books.title') }} showStats={false} stats={[]} />
        <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('books.notFound')}</p>
      </div>
    );
  }
  if ((!isNew && !saved.data) || objects.isLoading) return <Loader2 className="h-5 w-5 animate-spin text-slate-400" />;
  // Keyed by the saved version, so the form starts again from what the server holds after each save.
  // A new book may start with objects picked elsewhere (a catalog board, an object's menu): see lib/book.ts newBookHref.
  const start = isNew ? parseBookStart(params) : null;
  return <BookForm key={saved.data?.updatedAt ?? 'new'} id={id} saved={saved.data ?? null} start={start} />;
}

/** The book as the form holds it: everything but what the server sets. */
function draftOf(book: Book): Draft {
  return {
    title: book.title, subtitle: book.subtitle, introduction: book.introduction, coverObjectId: book.coverObjectId,
    coverImageId: book.coverImageId, objectIds: book.objectIds, order: book.order, index: book.index, paper: book.paper,
    tone: book.tone, parts: book.parts,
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
  const panel = `space-y-4 rounded-xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`;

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
    };
  });
  const [dirty, setDirty] = useState(false);
  const edit = (patch: Partial<Draft>) => { setDraft(d => ({ ...d, ...patch })); setDirty(true); };

  const byId = useMemo(() => new Map((objects.data ?? []).map(o => [o.id, o])), [objects.data]);
  const [search, setSearch] = useState('');
  const matches = useMemo(() => {
    const words = search.trim().toLowerCase();
    if (!words) return [];
    return (objects.data ?? [])
      .filter(o => !draft.objectIds.includes(o.id))
      .filter(o => [o.name, o.catalogId, ...(o.aliases ?? []), ...(o.nicknames ?? [])].some(s => s?.toLowerCase().includes(words)))
      .slice(0, SEARCH_LIMIT);
  }, [search, objects.data, draft.objectIds]);
  const add = (ids: string[]) => edit({ objectIds: appendIds(draft.objectIds, ids.filter(i => byId.has(i))) });
  const move = (i: number, by: -1 | 1) => {
    const ids = [...draft.objectIds];
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    edit({ objectIds: ids });
  };
  const removeAt = (objectId: string) => edit({
    objectIds: draft.objectIds.filter(x => x !== objectId),
    ...(draft.coverObjectId === objectId ? { coverObjectId: null, coverImageId: null } : {}),
  });

  const [catalog, setCatalog] = useState(CATALOG_LIST[0]?.id ?? '');
  const addCatalog = useMutation({
    mutationFn: () => getCatalogProgress(catalog),
    onSuccess: p => add(p.objects.filter(o => o.isImaged && o.libraryObjectId && !o.imagedVia).map(o => o.libraryObjectId!)),
  });
  const years = nightYears(observations.data ?? []);
  const [year, setYear] = useState('');
  const pickedYear = year || years[0] || '';

  const coverImages = useQuery({
    queryKey: ['processed-images-all', draft.coverObjectId],
    queryFn: () => getAllProcessedImagesForObject(draft.coverObjectId!),
    enabled: !!draft.coverObjectId,
  });
  const coverChoices = printableImages(coverImages.data ?? []);

  const save = useMutation({
    mutationFn: async (): Promise<Book> => {
      const body: BookBody = { ...draft, title: draft.title.trim() || t('books.defaultTitle') };
      return isNew ? createBook(body) : updateBook(id, body);
    },
    onSuccess: book => {
      queryClient.setQueryData(['book', book.id], book);
      void queryClient.invalidateQueries({ queryKey: BOOKS_QUERY_KEY });
      if (isNew) navigate(`/catalogs/books/${encodeURIComponent(book.id)}`, { replace: true });
    },
  });
  const saveAndPrint = async () => {
    const book = dirty || isNew ? await save.mutateAsync() : saved;
    if (book) navigate(`/print/book/${encodeURIComponent(book.id)}`);
  };

  return (
    <div className="space-y-6">
      <PageTitleRow
        title={isNew ? t('books.new') : draft.title || t('books.title')}
        isDark={isDark}
        back={{ to: '/catalogs/books', label: t('books.title') }}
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
            <Button onClick={() => void saveAndPrint()} disabled={save.isPending || draft.objectIds.length === 0 || (isNew && !isAdmin)}>
              <Printer className="h-4 w-4" />
              {t('books.print')}
            </Button>
          </div>
        )}
      />
      {save.isError && <p className="text-sm text-red-500">{t('books.saveFailed')}</p>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <section className={panel}>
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
                    {coverChoices.map(p => (
                      <option key={p.id} value={p.id}>{p.date ? nightLabel(p.date) : formatDate(new Date(p.uploadedAt), { day: 'numeric', month: 'short', year: 'numeric' })}</option>
                    ))}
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
            <fieldset>
              <legend className={label}>{t('books.fields.parts')}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {STORY_PARTS.map(p => (
                  <label key={p} className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={draft.parts.includes(p)}
                      onChange={e => edit({ parts: e.target.checked ? STORY_PARTS.filter(x => x === p || draft.parts.includes(x)) : draft.parts.filter(x => x !== p) })}
                    />
                    {to(`objectStory.parts.${p}`)}
                  </label>
                ))}
              </div>
            </fieldset>
          </section>
        </div>

        <section className={panel}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">{t('books.fields.objects', { count: draft.objectIds.length })}</h2>
            {draft.objectIds.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => edit({ objectIds: [], coverObjectId: null, coverImageId: null })}>{t('books.clear')}</Button>
            )}
          </div>

          <div>
            <label className="sr-only" htmlFor="book-search">{t('books.search')}</label>
            <input id="book-search" className={input} placeholder={t('books.search')} value={search} onChange={e => setSearch(e.target.value)} />
            {matches.length > 0 && (
              <ul className="mt-2 space-y-1">
                {matches.map(o => (
                  <li key={o.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate">{o.name} <span className={quiet}>{o.catalogId !== o.name ? o.catalogId : ''}</span></span>
                    <Button size="sm" variant="ghost" onClick={() => add([o.id])} aria-label={t('books.addOne', { name: o.name })}>
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={quiet}>{t('books.addFrom')}</span>
            <Button size="sm" variant="secondary" onClick={() => add((objects.data ?? []).map(o => o.id))}>{t('books.addAll')}</Button>
            <span className="inline-flex items-center gap-1">
              <Select size="sm" className="w-auto" aria-label={t('books.catalog')} value={catalog} onChange={e => setCatalog(e.target.value)}>
                {CATALOG_LIST.map(c => <option key={c.id} value={c.id}>{t(c.labelKey)}</option>)}
              </Select>
              <Button size="sm" variant="secondary" onClick={() => addCatalog.mutate()} disabled={addCatalog.isPending}>{t('books.add')}</Button>
            </span>
            {years.length > 0 && (
              <span className="inline-flex items-center gap-1">
                <Select size="sm" className="w-auto" aria-label={t('books.year')} value={pickedYear} onChange={e => setYear(e.target.value)}>
                  {years.map(y => <option key={y} value={y}>{y}</option>)}
                </Select>
                <Button size="sm" variant="secondary" onClick={() => add(objectsOfYear(observations.data ?? [], pickedYear))}>{t('books.add')}</Button>
              </span>
            )}
          </div>

          {draft.order !== 'manual' && draft.objectIds.length > 1 && <p className={helper}>{t('books.sortedOnPrint')}</p>}
          {draft.objectIds.length === 0 ? (
            <p className={`text-sm ${quiet}`}>{t('books.noObjects')}</p>
          ) : (
            <ol className="space-y-1">
              {draft.objectIds.map((oid, i) => {
                const o = byId.get(oid);
                return (
                  <li key={oid} className={`flex items-center gap-2 rounded-lg px-2 py-1 text-sm ${isDark ? 'bg-slate-800/60' : 'bg-slate-50'}`}>
                    <span className={`w-6 text-right tabular-nums ${quiet}`}>{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {o?.name ?? oid} <span className={quiet}>{o && o.catalogId !== o.name ? o.catalogId : ''}</span>
                      {!o && <span className={quiet}> · {t('books.missing')}</span>}
                    </span>
                    <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('books.moveUp')}><ArrowUp className="h-3.5 w-3.5" /></Button>
                    <Button size="sm" variant="ghost" disabled={i === draft.objectIds.length - 1} onClick={() => move(i, 1)} aria-label={t('books.moveDown')}><ArrowDown className="h-3.5 w-3.5" /></Button>
                    <Button size="sm" variant="ghost" onClick={() => removeAt(oid)} aria-label={t('books.remove')}><X className="h-3.5 w-3.5" /></Button>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
