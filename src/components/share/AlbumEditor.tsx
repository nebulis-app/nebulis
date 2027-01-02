import { Fragment, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Copy, CopyPlus, Download, ExternalLink, Info, Link2, Pencil, Play, Plus, RefreshCw, Share2, SlidersHorizontal, Sparkles, Star, Trash2, Undo2, X, BookImage, BookPlus, Printer } from 'lucide-react';
import { useMutateOnce } from '../../hooks/useMutateOnce';
import { useTheme } from '../../hooks/useTheme';
import { ConfirmModal } from '../ConfirmModal';
import { buttonClass } from '../ui/buttonClass';
import { Tip } from '../ui/Tip';
import { BackChevron } from '../ui/BackChevron';
import { ImageViewer } from '../gallery/ImageViewer';
import { SlideshowMode } from '../gallery/SlideshowMode';
import { getSettings } from '../../lib/api/settings';
import { createAlbum, getAlbum, updateAlbum, albumDownloadUrl, type Album, type AlbumRules, type SharedAlbumImage } from '../../lib/api/shares';
import { SmartAlbumDialog } from './SmartAlbumDialog';
import { describeRules } from './smartRules';
import { BOOKS_QUERY_KEY, listBooks } from '../../lib/api/books';
import { bookStartFromAlbum, newBookHref } from '../../lib/book';
import { useAuth } from '../../contexts/AuthContext';
import { ShareProblem } from './ShareProblem';
import { AddPicturesDialog } from './AddPicturesDialog';
import { AlbumMenu } from './AlbumMenu';
import { useAlbumAutosave } from './useAlbumAutosave';
import { copyLink } from './copyLink';
import { formatShareExpiry, SHARE_DOT, type AlbumShare } from './shareState';
import { ALBUM_MAX_IMAGES, SHARE_MAX_IMAGES, pictureDate, pictureLabel, pictureName, toLibraryImage } from './albumPictures';

/** How long the way back stays on screen after a picture is taken out. */
const UNDO_MS = 8000;

/** Where the album's shared page stands, with the one thing to do about it. */
function ShareStatus({ share, publishing, onPublish, onManage }: { share: AlbumShare; publishing: boolean; onPublish: () => void; onManage?: () => void }) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const [copied, setCopied] = useState(false);
  const { state, link } = share;
  if (state === 'none' || !link) return null;
  const date = formatShareExpiry(new Date(link.expiresAt));
  const text = {
    live: t('sharing.sharedUntil', { date }),
    changed: t('sharing.statusChanged'),
    broken: t('sharing.statusBroken'),
    expired: t('sharing.expiredOn', { date }),
  }[state];
  const copy = async () => {
    if (!(await copyLink(link.url))) return onManage?.(); // The dialog shows the address to select.
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const ghost = buttonClass('ghost', 'sm', isDark, '!h-9');
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`inline-flex items-center gap-2 text-[0.8125rem] ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
          <span className={`h-2 w-2 shrink-0 rounded-full ${SHARE_DOT[state]}`} aria-hidden="true" />
          {text}
        </span>
        {state === 'live' && (
          <button type="button" className={ghost} onClick={() => void copy()}>
            <Copy className="h-3.5 w-3.5" aria-hidden="true" /> {copied ? t('sharing.copied') : t('sharing.copy')}
          </button>
        )}
        {(state === 'live' || state === 'changed') && (
          <a className={ghost} href={link.url} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> {t('sharing.viewPage')}
          </a>
        )}
        {(state === 'changed' || state === 'broken') && (
          <button type="button" className={buttonClass('quiet', 'sm', isDark, '!h-9')} disabled={publishing} onClick={onPublish}>
            <RefreshCw className={`h-3.5 w-3.5 ${publishing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {t(state === 'broken' ? 'sharing.republish' : 'sharing.publishChanges')}
          </button>
        )}
        {state === 'expired' && onManage && (
          <button type="button" className={buttonClass('secondary', 'sm', isDark, '!h-9')} onClick={onManage}>
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" /> {t('sharing.shareAgain')}
          </button>
        )}
      </div>
      {(state === 'changed' || state === 'broken') && (
        <p className="text-xs text-slate-500">{t(state === 'broken' ? 'sharing.brokenHint' : 'sharing.changedHint')}</p>
      )}
    </div>
  );
}

const glass = 'flex h-9 w-9 items-center justify-center rounded-xl bg-black/30 text-white backdrop-blur-sm hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500';

function PictureTile({ id, name, primary, secondary, thumb, isCover, fixed, onOpen, onCover, onRemove }: {
  id: string; name: string; primary: string; secondary: string; thumb: string | undefined; isCover: boolean;
  /** A smart album's picture: it can be opened, but not moved, made the cover or taken out. */
  fixed: boolean;
  onOpen: () => void; onCover: () => void; onRemove: () => void;
}) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: fixed });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`relative overflow-hidden rounded-2xl border ${isDark ? 'bg-slate-900' : 'bg-white'} ${isCover ? 'border-accent-500' : isDark ? 'border-slate-800' : 'border-slate-200'} ${isDragging ? 'z-10 shadow-2xl' : ''}`}
    >
      {/* A click opens the picture; a drag (or Space, from the keyboard) moves it. */}
      <button type="button" {...(fixed ? {} : { ...attributes, ...listeners })} onClick={onOpen} aria-label={t('sharing.openPicture', { name })} className="block aspect-[4/3] w-full cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500">
        {thumb
          ? <img src={thumb} alt="" draggable={false} className="h-full w-full object-cover" />
          : <span className={`block h-full w-full ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />}
      </button>
      {!fixed && <>
      <Tip text={t('sharing.cover')} describe={false} className="absolute top-2 left-2 inline-flex">
        <button type="button" className={glass} onClick={onCover} aria-pressed={isCover} aria-label={t('sharing.setCover', { name })}>
          <Star className={`h-4 w-4 ${isCover ? 'fill-accent-300 text-accent-300' : ''}`} aria-hidden="true" />
        </button>
      </Tip>
      <Tip text={t('sharing.remove')} describe={false} className="absolute top-2 right-2 inline-flex">
        <button type="button" className={glass} onClick={onRemove} aria-label={t('sharing.removeNamed', { name })}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </Tip>
      </>}
      <div className="px-3 py-2">
        <p title={name} className={`truncate text-[0.8125rem] ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{primary}</p>
        {secondary && <p className="truncate text-xs text-slate-500">{secondary}</p>}
      </div>
    </li>
  );
}

interface Props {
  album: Album;
  onShare?: () => void;
  onDelete?: () => void;
  /** The album's links, when sharing is on. */
  share?: AlbumShare;
  onPublish?: () => void;
  publishing?: boolean;
}

/** The editor is remounted with `key={album.id}` so its draft starts from the loaded album, no effect needed. */
export function AlbumEditor({ album, onShare, onDelete, share, onPublish, publishing = false }: Props) {
  const { t } = useTranslation('library');
  const { t: tc } = useTranslation('common');
  const { t: tObs } = useTranslation('observations');
  const { t: tBooks } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const [title, setTitle] = useState(album.title);
  const [description, setDescription] = useState(album.description);
  const [draftTitle, setDraftTitle] = useState(album.title);
  const [draftDescription, setDraftDescription] = useState(album.description);
  const [editing, setEditing] = useState(false);
  const rules = album.rules ?? null;
  const [chosen, setOrder] = useState<string[]>(album.imageIds);
  // A smart album shows what the server says it holds now, which changes under the editor.
  const order = rules ? album.imageIds : chosen;
  const [editingRules, setEditingRules] = useState(false);
  const [cover, setCover] = useState<string | null>(album.coverImageId);
  const [confirming, setConfirming] = useState(false);
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [bookError, setBookError] = useState<Error | null>(null);
  // Autosave writes a removal within a second, so taking a picture out needs a way back.
  const [removed, setRemoved] = useState<{ id: string; index: number; wasCover: boolean }[]>([]);
  useEffect(() => {
    if (removed.length === 0) return;
    const timer = setTimeout(() => setRemoved([]), UNDO_MS);
    return () => clearTimeout(timer);
  }, [removed]);
  const remove = (id: string) => {
    const index = order.indexOf(id);
    if (index < 0) return;
    setRemoved(current => [...current, { id, index, wasCover: cover === id }]);
    setOrder(order.filter(value => value !== id));
  };
  const undoRemove = () => {
    const next = [...order];
    // Last out, first back, so each lands in the place it was taken from.
    for (const { id, index } of [...removed].reverse()) {
      if (!next.includes(id) && next.length < ALBUM_MAX_IMAGES) next.splice(index, 0, id);
    }
    setOrder(next);
    const wasCover = removed.find(entry => entry.wasCover);
    if (wasCover) setCover(wasCover.id);
    setRemoved([]);
  };
  const titleField = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  useEffect(() => {
    if (editing) {
      titleField.current?.focus();
      titleField.current?.select();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing]);

  const startEditing = () => {
    setDraftTitle(title);
    setDraftDescription(description);
    setEditing(true);
  };
  const cancelEditing = () => {
    returnFocus.current = true;
    setEditing(false);
  };
  const saveEditing = () => {
    setTitle(draftTitle);
    setDescription(draftDescription);
    returnFocus.current = true;
    setEditing(false);
  };
  const onEditKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveEditing();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelEditing();
    }
  };

  const records = new Map((album.images ?? []).map(image => [image.id, image]));
  // The pictures in album order. One just added shows once the album has been read again.
  const pictures = order.map(id => records.get(id)).filter((record): record is SharedAlbumImage => !!record);
  const viewable = pictures.map(record => toLibraryImage(record, t));
  const byId = new Map(viewable.map(image => [image.albumImageId, image]));
  // When every picture would carry the same name, the date is what tells them apart.
  const sameName = pictures.length > 1 && pictures.every(p => !p.title && p.objectId === pictures[0].objectId);

  const autosave = useAlbumAutosave(album.id, rules ? { title, description } : {
    title,
    description,
    imageIds: order,
    coverImageId: cover && order.includes(cover) ? cover : order[0] ?? null,
  });
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const changeRules = useMutation({
    mutationFn: (next: AlbumRules) => updateAlbum(album.id, { rules: next }),
    onSuccess: () => {
      setEditingRules(false);
      for (const key of [['albums'], ['album', album.id], ['shares']]) void qc.invalidateQueries({ queryKey: key });
    },
  });
  const duplicate = useMutation({
    mutationFn: () => createAlbum({ title: t('sharing.smart.copyTitle', { title: title || t('sharing.untitled') }).slice(0, 120), description, imageIds: order }),
    onSuccess: copy => {
      void qc.invalidateQueries({ queryKey: ['albums'] });
      navigate(`/library/albums/${encodeURIComponent(copy.id)}`);
    },
  });
  const duplicateOnce = useMutateOnce(duplicate);
  const books = useQuery({ queryKey: BOOKS_QUERY_KEY, queryFn: listBooks });
  const madeHere = (books.data ?? []).filter(book => book.albumId === album.id);
  // Saved, then read back, so the book starts from the pictures on screen.
  const makeBook = async () => {
    setBookError(null);
    try {
      if (!(await autosave.flush())) return; // `autosave.error` says why; a book now would have the old pictures.
      const start = bookStartFromAlbum(await getAlbum(album.id));
      navigate(newBookHref(start), { state: { objectPictureIds: start.objectPictureIds, picturesPerObject: start.picturesPerObject } });
    } catch (error) {
      setBookError(error as Error);
    }
  };
  const slideshowSettings = useQuery({ queryKey: ['settings'], queryFn: getSettings, enabled: playing });

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } }),
  );
  const dragged = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setOrder(current => arrayMove(current, current.indexOf(String(active.id)), current.indexOf(String(over.id))));
  };

  const secondary = buttonClass('secondary', 'md', isDark);
  const field = `w-full rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/30 ${
    isDark
      ? 'border-slate-700/80 bg-slate-900/60 hover:border-slate-600 focus:border-accent-500/40'
      : 'border-slate-200 bg-white hover:border-slate-300 focus:border-accent-400'
  }`;
  const full = order.length >= ALBUM_MAX_IMAGES;

  return (
    <div className="space-y-6">
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-[16rem] flex-1 items-start gap-1">
          <BackChevron to="/library/albums" label={tc('nav.albums')} />
          <div className="min-w-0 flex-1 space-y-2">
            {editing ? (
              <>
                <h2 className="sr-only">{title || t('sharing.untitled')}</h2>
                <input
                  ref={titleField}
                  aria-label={t('sharing.albumTitle')}
                  className={`${field} px-3 py-1 font-display text-2xl font-bold ${isDark ? 'text-slate-100 placeholder-slate-500' : 'text-slate-900 placeholder-slate-400'}`}
                  value={draftTitle}
                  maxLength={120}
                  placeholder={t('sharing.untitled')}
                  onChange={event => setDraftTitle(event.target.value)}
                  onKeyDown={onEditKeyDown}
                />
                <input
                  aria-label={t('sharing.albumDescription')}
                  className={`${field} px-3 py-2.5 text-sm ${isDark ? 'text-slate-300 placeholder-slate-500' : 'text-slate-700 placeholder-slate-400'}`}
                  value={draftDescription}
                  maxLength={600}
                  placeholder={t('sharing.descriptionPlaceholder')}
                  onChange={event => setDraftDescription(event.target.value)}
                  onKeyDown={onEditKeyDown}
                />
              </>
            ) : (
              <div className="min-w-0 max-sm:pr-12">
                <h2 className={`break-words font-display text-2xl font-bold tracking-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                  {title || t('sharing.untitled')}
                </h2>
                {description && (
                  <p className={`mt-1 whitespace-pre-line break-words text-sm leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{description}</p>
                )}
              </div>
            )}
            {rules && !editing && (
              <div className="flex flex-wrap items-center gap-x-2">
                <p className={`flex min-w-0 items-center gap-1.5 text-[0.8125rem] ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                  <Sparkles className="h-4 w-4 shrink-0 text-accent-500" aria-hidden="true" />
                  <span className="sr-only">{t('sharing.smart.badge')}: </span>
                  {describeRules(rules, t)}
                </p>
                <button type="button" className={buttonClass('ghost', 'sm', isDark, '!h-9')} onClick={() => setEditingRules(true)}>
                  <SlidersHorizontal className="h-4 w-4" aria-hidden="true" /> {t('sharing.smart.editRules')}
                </button>
              </div>
            )}
            <p className="pt-0.5 text-xs text-slate-500">
              {/* How to work with the pictures, behind the info mark. The whole line is the target. */}
              <Tip text={order.length > 0 && !rules ? t('sharing.dragHint') : null} focusable={!rules} below className={`inline-block rounded-lg py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${rules ? '' : 'cursor-help'}`}>
                {rules ? t('sharing.pictureCount', { count: order.length }) : t('sharing.pictureCountOf', { count: order.length, max: ALBUM_MAX_IMAGES })}
                {!editing && (
                  <> &middot; <span role="status">{autosave.saving && !autosave.error ? t('sharing.saving') : autosave.error ? t('sharing.notSaved') : t('sharing.saved')}</span></>
                )}
                {order.length > 0 && !rules && <Info className="ml-1.5 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />}
              </Tip>
            </p>
            {!editing && share && (
              <ShareStatus
                share={share}
                publishing={publishing}
                onPublish={() => void autosave.flush().then(saved => { if (saved) onPublish?.(); })}
                onManage={onShare}
              />
            )}
          </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {editing ? (
              <>
                <button type="button" className={buttonClass('ghost', 'md', isDark)} onClick={cancelEditing}>
                  {t('sharing.cancel')}
                </button>
                <button type="button" className={buttonClass('primary', 'md', isDark)} onClick={saveEditing}>
                  {t('sharing.saveAlbum')}
                </button>
              </>
            ) : (
              <>
                {viewable.length > 0 && (
                  <button type="button" className={secondary} onClick={() => setPlaying(true)}>
                    <Play className="h-4 w-4" aria-hidden="true" /> {t('sharing.slideshow')}
                  </button>
                )}
                {order.length > 0 && (
                  <AlbumMenu
                    label={t('sharing.share')}
                    placement="down"
                    trigger={{ text: t('sharing.share'), icon: <Share2 className="h-4 w-4" aria-hidden="true" />, className: secondary }}
                    items={[
                      // Saved first, so the page that gets published is the album on screen.
                      ...(onShare ? [{ label: t(share?.link ? 'sharing.menuManageLink' : 'sharing.menuLink'), icon: <Link2 className="h-4 w-4" aria-hidden="true" />, onSelect: () => void autosave.flush().then(() => onShare()) }] : []),
                      ...(viewable.length > 0 ? [{ label: t('sharing.menuDownloadZip'), icon: <Download className="h-4 w-4" aria-hidden="true" />, href: albumDownloadUrl(album.id) }] : []),
                      ...(isAdmin ? [{ label: tObs('objectStory.makeBook'), icon: <BookPlus className="h-4 w-4" aria-hidden="true" />, onSelect: () => void makeBook(), separated: true }] : []),
                    ]}
                  />
                )}
                <button ref={editButton} type="button" className={secondary} onClick={startEditing}>
                  <Pencil className="h-4 w-4" aria-hidden="true" /> {t('sharing.editAlbum')}
                </button>
                {!rules && (
                  <Tip text={full ? t('sharing.roomLeft', { count: 0 }) : undefined} describe={false} className="inline-flex">
                    <button type="button" className={buttonClass('primary', 'md', isDark)} disabled={full} onClick={() => setAdding(true)}>
                      <Plus className="h-4 w-4" aria-hidden="true" /> {t('sharing.addPictures')}
                    </button>
                  </Tip>
                )}
                {(onDelete || (rules && order.length > 0)) && (
                  <div className="max-sm:absolute max-sm:right-0 max-sm:top-0">
                    <AlbumMenu
                      label={t('sharing.albumActions', { title: title || t('sharing.untitled') })}
                      placement="down"
                      items={[
                        ...(rules && order.length > 0 ? [{ label: t('sharing.smart.duplicate'), icon: <CopyPlus className="h-4 w-4" aria-hidden="true" />, onSelect: () => { duplicateOnce(); } }] : []),
                        ...(onDelete ? [{ label: t('sharing.deleteAlbum'), icon: <Trash2 className="h-4 w-4" aria-hidden="true" />, onSelect: () => setConfirming(true), danger: true, separated: !!rules && order.length > 0 }] : []),
                      ]}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      <ShareProblem error={autosave.error ?? bookError ?? duplicate.error} />
      <div className="space-y-3">
        {order.length === 0 && <p className="text-sm text-slate-500">{t(rules ? 'sharing.smart.empty' : 'sharing.hint')}</p>}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dragged}>
          <SortableContext items={order} strategy={rectSortingStrategy}>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {order.map((id, index) => {
                const image = byId.get(id);
                const record = records.get(id);
                return (
                  <Fragment key={id}>
                  {index === SHARE_MAX_IMAGES && (share || onShare) && (
                    <li className="col-span-full flex items-center gap-3 py-1 text-xs text-slate-500">
                      <span className={`h-px flex-1 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} aria-hidden="true" />
                      {t('sharing.notOnPage')}
                      <span className={`h-px flex-1 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} aria-hidden="true" />
                    </li>
                  )}
                  <PictureTile
                    id={id}
                    name={record ? (sameName ? pictureName(record, t) : pictureLabel(record, t)) : ''}
                    primary={record ? (sameName && pictureDate(record)) || pictureLabel(record, t) : ''}
                    secondary={!record ? '' : sameName && pictureDate(record) ? (record.kind === 'stacked' ? t('sharing.telescopeStack') : record.objectName) : pictureDate(record)}
                    thumb={image?.thumbUrl}
                    isCover={!rules && cover === id}
                    fixed={!!rules}
                    onOpen={() => { const index = viewable.findIndex(item => item.albumImageId === id); if (index >= 0) setViewing(index); }}
                    onCover={() => setCover(id)}
                    onRemove={() => remove(id)}
                  />
                  </Fragment>
                );
              })}
            </ul>
          </SortableContext>
        </DndContext>
      </div>
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex justify-center px-4">
        {removed.length > 0 && (
          <div className={`pointer-events-auto flex items-center gap-3 rounded-2xl border py-1.5 pl-4 pr-1.5 shadow-lg ${isDark ? 'border-slate-700 bg-slate-800 text-slate-200' : 'border-slate-200 bg-white text-slate-700'}`}>
            <span className="text-sm">{t('sharing.removedFromAlbum', { count: removed.length })}</span>
            <button type="button" className={buttonClass('quiet', 'md', isDark)} onClick={undoRemove}>
              <Undo2 className="h-4 w-4" aria-hidden="true" /> {t('sharing.undo')}
            </button>
          </div>
        )}
      </div>
      {madeHere.length > 0 && (
        <section className="space-y-2">
          <h3 className={`text-sm font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{t('sharing.madeFromAlbum')}</h3>
          <ul className="space-y-2">
            {madeHere.map(book => (
              <li key={book.id} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-4 py-2.5 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
                <BookImage className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                <span className={`min-w-0 flex-1 truncate text-sm font-medium ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{book.title}</span>
                {isAdmin && (
                  <Link className={buttonClass('ghost', 'sm', isDark)} to={`/library/books/${encodeURIComponent(book.id)}`}>
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> {tBooks('books.edit')}
                  </Link>
                )}
                <Link className={buttonClass('secondary', 'sm', isDark)} to={`/print/book/${encodeURIComponent(book.id)}`}>
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" /> {tBooks('books.print')}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {editingRules && rules && (
        <SmartAlbumDialog heading={t('sharing.smart.editRules')} confirmLabel={t('sharing.saveAlbum')} initialRules={rules} pending={changeRules.isPending} error={changeRules.error} onClose={() => setEditingRules(false)} onConfirm={next => changeRules.mutate(next)} />
      )}
      {adding && (
        <AddPicturesDialog
          albumTitle={title || t('sharing.untitled')}
          inAlbum={order}
          objects={[...new Map(pictures.map(p => [p.objectId, p.objectName || p.objectId]))].map(([id, name]) => ({ id, name }))}
          onClose={() => setAdding(false)}
          onAdd={ids => { setOrder(current => [...current, ...ids.filter(id => !current.includes(id))]); setAdding(false); }}
        />
      )}
      {viewing !== null && viewable.length > 0 && (
        <ImageViewer images={viewable} initialIndex={viewing} isAdmin={false} onClose={() => setViewing(null)} />
      )}
      {playing && slideshowSettings.isFetched && (
        <SlideshowMode
          initialImages={viewable}
          inOrder
          favoritesOnly={false}
          processedOnly={false}
          showInfo={slideshowSettings.data?.planetariumShowInfo ?? true}
          rotateCCW={slideshowSettings.data?.slideshowRotateCCW ?? false}
          slideshowStyle={slideshowSettings.data?.slideshowStyle ?? 'kenBurns'}
          onExit={() => setPlaying(false)}
        />
      )}
      {confirming && (
        <ConfirmModal
          title={t('sharing.deleteAlbum')}
          message={t('sharing.deleteAlbumConfirm')}
          confirmLabel={t('sharing.delete')}
          onCancel={() => setConfirming(false)}
          onConfirm={() => { setConfirming(false); autosave.stop(); onDelete?.(); }}
        />
      )}
    </div>
  );
}
