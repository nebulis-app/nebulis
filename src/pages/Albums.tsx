import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookPlus, ChevronLeft, Images, Loader2, Plus, Settings, Sparkles } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { BookCard } from '../components/share/BookCard';
import { BOOKS_QUERY_KEY, deleteBook, listBooks, type Book } from '../lib/api/books';
import {
  createAlbum,
  deleteAlbum,
  getAlbum,
  listAlbums,
  listShares,
  getShareSettings,
  updateAlbum,
  updateShare,
  type AlbumRules,
  type AlbumSummary,
} from '../lib/api/shares';
import { SmartAlbumDialog } from '../components/share/SmartAlbumDialog';
import { ConfirmModal } from '../components/ConfirmModal';
import { AlbumNameDialog } from '../components/share/AlbumNameDialog';
import { useMutateOnce } from '../hooks/useMutateOnce';
import { useTheme } from '../hooks/useTheme';
import { buttonClass } from '../components/ui/buttonClass';
import { useTabStatsSlot } from '../components/ui/tabStatsSlotContext';
import { AlbumCard } from '../components/share/AlbumCard';
import { AlbumMenu } from '../components/share/AlbumMenu';
import { AlbumEditor } from '../components/share/AlbumEditor';
import { ShareDialog } from '../components/share/ShareDialog';
import { ShareNotice } from '../components/share/ShareNotice';
import { ShareProblem } from '../components/share/ShareProblem';
import { albumShare } from '../components/share/shareState';
import { copyLink } from '../components/share/copyLink';
import { segment, segmentGroup } from '../components/filters/selection';

export default function Albums() {
  const { t } = useTranslation('library');
  const { t: tc } = useTranslation('common');
  const { t: tb } = useTranslation('catalogs');
  const { isAdmin } = useAuth();
  const { isDark } = useTheme();
  const tabRowSlot = useTabStatsSlot();
  const qc = useQueryClient();
  const navigate = useNavigate();

  const albums = useQuery({ queryKey: ['albums'], queryFn: listAlbums });
  const links = useQuery({ queryKey: ['shares'], queryFn: listShares });
  const settings = useQuery({ queryKey: ['share-settings'], queryFn: getShareSettings });

  // The open album lives in the address, so the browser's Back leaves it.
  const selectedId = useParams().albumId ?? null;
  const open = (id: string) => navigate(`/library/albums/${encodeURIComponent(id)}`);
  const close = () => navigate('/library/albums');
  // "Share object" arrives with the album it just made and what did not fit.
  const leftOut = (useLocation().state as { leftOut?: number } | null)?.leftOut;
  const detail = useQuery({
    queryKey: ['album', selectedId],
    queryFn: () => getAlbum(selectedId as string),
    enabled: !!selectedId,
    // The editor starts from this read, so it must never start from an old one.
    gcTime: 0,
  });

  const [shareId, setShareId] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // What the grid shows lives in the address, so Back and a bookmark keep it.
  const [params, setParams] = useSearchParams();
  const books = useQuery({ queryKey: BOOKS_QUERY_KEY, queryFn: listBooks });
  const [deletingBook, setDeletingBook] = useState<Book | null>(null);
  const removeBook = useMutation({
    mutationFn: deleteBook,
    onSuccess: () => qc.invalidateQueries({ queryKey: BOOKS_QUERY_KEY }),
    onSettled: () => setDeletingBook(null),
  });
  // A link made during this visit is dated after it, so the clock is only needed once.
  const [openedAt] = useState(() => Date.now());

  const [naming, setNaming] = useState(false);
  const [renaming, setRenaming] = useState<AlbumSummary | null>(null);
  const [namingSmart, setNamingSmart] = useState(false);
  const [deleting, setDeleting] = useState<AlbumSummary | null>(null);

  const create = useMutation({
    mutationFn: (title: string) => createAlbum({ title }),
    onSuccess: (album) => {
      setNaming(false);
      void qc.invalidateQueries({ queryKey: ['albums'] });
      open(album.id);
    },
  });
  const createSmart = useMutation({
    mutationFn: ({ title, rules }: { title: string; rules: AlbumRules }) => createAlbum({ title, rules }),
    onSuccess: (album) => {
      setNamingSmart(false);
      void qc.invalidateQueries({ queryKey: ['albums'] });
      open(album.id);
    },
  });
  const createOnce = useMutateOnce(create);
  const createSmartOnce = useMutateOnce(createSmart);
  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => updateAlbum(id, { title }),
    onSuccess: () => {
      setRenaming(null);
      void qc.invalidateQueries({ queryKey: ['albums'] });
    },
  });
  const removeAlbum = useMutation({
    mutationFn: (id: string) => deleteAlbum(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['albums'] });
      void qc.invalidateQueries({ queryKey: ['shares'] });
      close();
    },
  });
  const updatePages = useMutation({
    mutationFn: (ids: string[]) => Promise.all(ids.map(id => updateShare(id))),
    onSettled: () => qc.invalidateQueries({ queryKey: ['shares'] }),
  });

  const linkList = links.data ?? [];
  const albumList = albums.data ?? [];
  const copy = async (albumId: string, url: string) => {
    if (!(await copyLink(url))) return setShareId(albumId); // The dialog shows the address to select.
    setCopied(albumId);
    setTimeout(() => setCopied(null), 2000);
  };

  // Albums work without sharing. Until the server says it is on, nothing about links is shown.
  const sharingOn = !!settings.data?.available && settings.data.enabled;

  const shared = albumList.find(album => album.id === shareId);
  const dialog = sharingOn && shared && (
    <ShareDialog album={shared} links={linkList.filter(link => link.albumId === shared.id)} now={openedAt} onClose={() => setShareId(null)} />
  );
  const problem = <ShareProblem error={albums.error ?? links.error ?? books.error ?? create.error ?? rename.error ?? removeAlbum.error ?? removeBook.error ?? updatePages.error} />;
  const loading = (
    <div role="status" className="flex items-center gap-2 py-4 text-sm text-slate-500">
      <Loader2 className="h-5 w-5 animate-spin text-slate-400" aria-hidden="true" />
      {t('sharing.loading')}
    </div>
  );
  const backLinkClass = `-my-1 inline-flex items-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${isDark ? 'text-slate-400 hover:text-accent-400' : 'text-slate-500 hover:text-accent-600'}`;

  if (selectedId) {
    const share = sharingOn && detail.data ? albumShare(detail.data, linkList, openedAt) : undefined;
    const staleLinks = share?.stale ?? [];
    return (
      <div className="space-y-4">
        {!!leftOut && <p role="status" className="text-sm text-slate-500">{t('sharing.leftOut', { count: leftOut })}</p>}
        {problem}
        <ShareProblem error={detail.error} />
        {detail.data && (
          <AlbumEditor
            key={detail.data.id}
            album={detail.data}
            onShare={sharingOn ? () => setShareId(selectedId) : undefined}
            onDelete={() => removeAlbum.mutate(selectedId)}
            share={share}
            onPublish={() => updatePages.mutate(staleLinks.map(link => link.id))}
            publishing={updatePages.isPending && staleLinks.some(link => updatePages.variables?.includes(link.id))}
          />
        )}
        {!detail.data && (detail.isLoading ? loading : (
          <Link to="/library/albums" className={backLinkClass}>
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" /> {tc('nav.albums')}
          </Link>
        ))}
        {dialog}
      </div>
    );
  }

  const bookList = books.data ?? [];
  // What it is. Which albums have a link is shown by the link badge on each card, not by a filter.
  const views = [
    { id: 'all', label: t('sharing.filterAll'), count: albumList.length + bookList.length },
    { id: 'albums', label: tc('nav.albums'), count: albumList.length },
    { id: 'books', label: tb('books.title'), count: bookList.length },
  ];
  const asked = params.get('show');
  const view = views.find(v => v.id === asked)?.id ?? 'all';
  const show = (id: string) => setParams(id === 'all' ? {} : { show: id }, { replace: true });
  const shownAlbums = [...(view === 'books' ? [] : albumList)].sort((a, b) => b.updatedAt - a.updatedAt);
  const shownBooks = [...(view === 'albums' ? [] : bookList)].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const shownCount = shownAlbums.length + shownBooks.length;
  const total = albumList.length + bookList.length;
  const grid = 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5';
  const albumCards = (
    <ul className={grid}>
      {shownAlbums.map(album => {
        const share = albumShare(album, linkList, openedAt);
        return (
          <AlbumCard
            key={album.id}
            album={album}
            share={share}
            sharing={sharingOn}
            copied={copied === album.id}
            updating={updatePages.isPending && !!share.link && updatePages.variables?.some(id => share.stale.some(link => link.id === id))}
            onOpen={() => open(album.id)}
            onShare={() => setShareId(album.id)}
            onCopy={() => share.link && void copy(album.id, share.link.url)}
            onUpdate={() => updatePages.mutate(share.stale.map(link => link.id))}
            onRename={() => setRenaming(album)}
            onDelete={() => setDeleting(album)}
          />
        );
      })}
    </ul>
  );
  const bookCards = (
    <ul className={grid}>
      {shownBooks.map(book => <BookCard key={book.id} book={book} isAdmin={isAdmin} onDelete={() => setDeletingBook(book)} />)}
    </ul>
  );
  // The way to the sharing settings: the right end of the tab row from `lg` up, the filter row below it.
  const sharingSettings = settings.data?.available ? (
    <Link to="/settings?tab=sharing" className={buttonClass('ghost', 'md', isDark)}>
      <Settings className="h-4 w-4" aria-hidden="true" />
      {t('sharing.settings')}
    </Link>
  ) : null;
  const heading = `font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`;

  return (
    <div className="space-y-4">
      {/* One row: what is showing, what limits a link, and the page's action. On a phone the notice drops below. */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h2 className="sr-only">{tc('nav.albums')}</h2>
        {total > 0 && (
          <div role="group" aria-label={t('sharing.filterLabel')} className={segmentGroup(isDark)}>
            {views.map(v => (
              <button
                key={v.id}
                type="button"
                aria-pressed={view === v.id}
                onClick={() => show(v.id)}
                className={segment(isDark, view === v.id)}
              >
                {v.label}
                {' '}
                <span className="tabular-nums opacity-70">{v.count}</span>
              </button>
            ))}
          </div>
        )}
        <div className="order-last basis-full empty:hidden xl:order-none xl:basis-0 xl:grow">
          {view !== 'books' && <ShareNotice settings={settings.data} error={settings.error} />}
        </div>
        {sharingSettings && <div className={`ml-auto ${tabRowSlot ? 'lg:hidden' : ''}`}>{sharingSettings}</div>}
        {tabRowSlot && sharingSettings && createPortal(sharingSettings, tabRowSlot)}
        {isAdmin && (
          <div className={sharingSettings ? (tabRowSlot ? 'lg:ml-auto' : '') : 'ml-auto'}>
            <AlbumMenu
              label={t('sharing.newMenu')}
              placement="down"
              trigger={{ text: t('sharing.newMenu'), icon: <Plus className="h-4 w-4" aria-hidden="true" />, className: buttonClass('primary', 'md', isDark) }}
              items={[
                { label: t('sharing.newAlbum'), icon: <Images className="h-4 w-4" aria-hidden="true" />, onSelect: () => setNaming(true) },
                { label: t('sharing.smart.new'), icon: <Sparkles className="h-4 w-4" aria-hidden="true" />, onSelect: () => setNamingSmart(true) },
                { label: tb('books.new'), icon: <BookPlus className="h-4 w-4" aria-hidden="true" />, onSelect: () => navigate('/library/books/new') },
              ]}
            />
          </div>
        )}
      </header>
      {problem}

      {total > 0 && shownCount === 0 && view !== 'all' && (
        <p className="py-12 text-center text-sm text-slate-500">{view === 'books' ? tb('books.empty') : t('sharing.noAlbums')}</p>
      )}

      {albums.isLoading || books.isLoading ? loading : total > 0 ? (
        view === 'all' && shownAlbums.length > 0 && shownBooks.length > 0 ? (
          <div className="space-y-8">
            <section className="space-y-3">
              <h3 className={heading}>{tc('nav.albums')}</h3>
              {albumCards}
            </section>
            <section className="space-y-3">
              <h3 className={heading}>{tb('books.title')}</h3>
              {bookCards}
            </section>
          </div>
        ) : shownCount > 0 && (
          <>
            {shownAlbums.length > 0 && albumCards}
            {shownBooks.length > 0 && bookCards}
          </>
        )
      ) : albums.isSuccess && !books.isLoading && (
        <div className="space-y-2 py-12 text-center">
          <p className={`text-sm ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{t('sharing.noAlbums')}</p>
          <p className="text-sm text-slate-500">{t('sharing.intro')}</p>
        </div>
      )}
      {dialog}
      {deletingBook && (
        <ConfirmModal
          title={tb('books.delete')}
          message={tb('books.deleteConfirm', { title: deletingBook.title })}
          confirmLabel={tb('books.delete')}
          pending={removeBook.isPending}
          onConfirm={() => removeBook.mutate(deletingBook.id)}
          onCancel={() => setDeletingBook(null)}
        />
      )}
      {naming && (
        <AlbumNameDialog heading={t('sharing.newAlbum')} confirmLabel={t('sharing.create')} pending={create.isPending} error={create.error} onClose={() => { create.reset(); setNaming(false); }} onConfirm={createOnce} />
      )}
      {namingSmart && (
        <SmartAlbumDialog withName heading={t('sharing.smart.new')} confirmLabel={t('sharing.create')} pending={createSmart.isPending} error={createSmart.error} onClose={() => setNamingSmart(false)} onConfirm={(rules, title) => createSmartOnce({ title, rules })} />
      )}
      {renaming && (
        <AlbumNameDialog heading={t('sharing.renameAlbum')} confirmLabel={t('sharing.rename')} initialName={renaming.title} pending={rename.isPending} error={rename.error} onClose={() => { rename.reset(); setRenaming(null); }} onConfirm={title => rename.mutate({ id: renaming.id, title })} />
      )}
      {deleting && (
        <ConfirmModal
          title={t('sharing.deleteAlbum')}
          message={t('sharing.deleteAlbumConfirm')}
          confirmLabel={t('sharing.delete')}
          onCancel={() => setDeleting(null)}
          onConfirm={() => { removeAlbum.mutate(deleting.id); setDeleting(null); }}
        />
      )}
    </div>
  );
}
