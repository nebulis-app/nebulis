import { useDeferredValue, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Check, Search, X } from 'lucide-react';
import { getAllLibraryImages } from '../../lib/api/library';
import { useTheme } from '../../hooks/useTheme';
import { useProgressiveList } from '../../hooks/useProgressiveList';
import { normalizeSearch } from '../../lib/dsoSearch';
import { formatDate } from '../../lib/formatLocale';
import { dateFromKey } from '../../lib/nightWindow';
import { Modal } from '../ui/Modal';
import { buttonClass } from '../ui/buttonClass';
import { getInputClass } from '../ui/formClasses';
import { ShareProblem } from './ShareProblem';
import { Pill } from '../filters/toolbarParts';
import { ALBUM_MAX_IMAGES } from './albumPictures';

interface Props {
  albumTitle: string;
  /** Ids already in the album. */
  inAlbum: string[];
  /** The objects the album already has pictures of, offered as a filter. */
  objects?: { id: string; name: string }[];
  onAdd: (ids: string[]) => void;
  onClose: () => void;
}

/** The whole library to pick from, several pictures at a time. */
export function AddPicturesDialog({ albumTitle, inAlbum, objects = [], onAdd, onClose }: Props) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState('all');
  const images = useQuery({ queryKey: ['all-library-images'], queryFn: getAllLibraryImages, staleTime: 5 * 60 * 1000 });
  const query = normalizeSearch(useDeferredValue(search));
  const shown = useMemo(() => (images.data ?? [])
    .filter(image => !!image.albumImageId)
    .filter(image => filter === 'all' || (filter === 'favorites' ? image.isFavorite : filter === 'processed' ? image.isProcessed : `object:${image.objectId}` === filter))
    .filter(image => !query || [image.objectName, image.name, image.objectId].some(field => normalizeSearch(field).includes(query)))
    // Newest first: the pictures just taken are the ones most often added.
    .sort((a, b) => b.date.localeCompare(a.date)), [images.data, query, filter]);
  // More than a few objects and the chips stop being a shortcut; search does that job.
  const filters = [
    { id: 'all', label: t('sharing.filterAll') },
    { id: 'favorites', label: t('sharing.filterFavorites') },
    { id: 'processed', label: t('sharing.filterProcessed') },
    ...(objects.length <= 3 ? objects.map(object => ({ id: `object:${object.id}`, label: object.name })) : []),
  ];
  const { visible, hasMore, setSentinel } = useProgressiveList(shown, 60);
  const room = ALBUM_MAX_IMAGES - inAlbum.length - picked.length;
  const heading = t('sharing.addPicturesTitle', { title: albumTitle });
  const toggle = (id: string) => setPicked(current => (current.includes(id) ? current.filter(value => value !== id) : [...current, id]));

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={heading}
      className={`flex h-[85vh] w-full max-w-4xl flex-col rounded-3xl border shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <h2 aria-hidden="true" className={`truncate font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{heading}</h2>
        <button type="button" className={buttonClass('ghost', 'md', isDark, 'w-10 !px-0')} onClick={onClose} aria-label={t('sharing.close')}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="relative px-5 pt-3">
        <Search className="absolute left-8 top-1/2 mt-1.5 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden="true" />
        <input type="search" className={`${getInputClass(isDark)} !pl-10`} value={search} onChange={event => setSearch(event.target.value)} placeholder={t('sharing.searchPictures')} aria-label={t('sharing.searchPictures')} />
      </div>
      <div role="group" aria-label={t('sharing.pictureFilterLabel')} className="flex flex-wrap gap-1.5 px-5 pt-3">
        {filters.map(item => (
          <Pill key={item.id} kind="choice" isDark={isDark} active={filter === item.id} onClick={() => setFilter(item.id)}>
            {item.label}
          </Pill>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <ShareProblem error={images.error} />
        {images.isLoading && <p role="status" className="text-sm text-slate-500">{t('galleryPage.loadingImages')}</p>}
        {images.isSuccess && shown.length === 0 && <p className="text-sm text-slate-500">{t('sharing.noPicturesFound')}</p>}
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {visible.map(image => {
            const id = image.albumImageId!;
            const added = inAlbum.includes(id);
            const on = picked.includes(id);
            const date = image.date === 'unknown' ? '' : formatDate(dateFromKey(image.date), { month: 'short', day: 'numeric', year: 'numeric' });
            return (
              <li key={image.path}>
                <button
                  type="button"
                  aria-pressed={added || on}
                  aria-label={`${image.objectName} ${image.name}`}
                  disabled={added || (!on && room <= 0)}
                  onClick={() => toggle(id)}
                  className={`relative block w-full overflow-hidden rounded-2xl border text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:opacity-40 ${on ? 'border-accent-500 ring-2 ring-accent-500' : isDark ? 'border-slate-800' : 'border-slate-200'}`}
                >
                  <img src={image.thumbUrl} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover" />
                  {(on || added) && (
                    <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-accent-500 text-slate-950">
                      <Check className="h-4 w-4" aria-hidden="true" />
                    </span>
                  )}
                  <span className={`block truncate px-3 pt-2 text-[0.8125rem] ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{image.objectName}</span>
                  <span className="block truncate px-3 pb-2 text-xs text-slate-500">{added ? t('sharing.alreadyAdded') : date}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {hasMore && <div ref={setSentinel} aria-hidden="true" className="h-px" />}
      </div>
      <div className={`flex flex-wrap items-center justify-between gap-3 border-t px-5 py-4 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <p role="status" className="text-sm text-slate-500">{t('sharing.roomLeft', { count: Math.max(0, room) })}</p>
        <div className="flex gap-2">
          <button type="button" className={buttonClass('ghost', 'md', isDark)} onClick={onClose}>{t('sharing.cancel')}</button>
          <button type="button" className={buttonClass('primary', 'md', isDark)} disabled={picked.length === 0} onClick={() => onAdd(picked)}>
            {picked.length === 0 ? t('sharing.addPictures') : t('sharing.addCount', { count: picked.length })}
          </button>
        </div>
      </div>
    </Modal>
  );
}
