import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { ShareProblem } from './ShareProblem';
import { Modal } from '../ui/Modal';
import { buttonClass } from '../ui/buttonClass';
import { getInputClass } from '../ui/formClasses';
import { createAlbum, getAlbum, listAlbums, updateAlbum, type AlbumSummary } from '../../lib/api/shares';
import { getAllLibraryImages } from '../../lib/api/library';
import { ALBUM_MAX_IMAGES, type AlbumTarget } from './albumPictures';

/**
 * The "Add to album…" dialog, opened from the picture viewers and the Gallery through the
 * `nebulis:add-to-album` window event. Keeping it out of them means one dialog and no prop drilling
 * through every caller.
 */
export function AddToAlbumHost() {
  const { t } = useTranslation('library');
  const [target, setTarget] = useState<AlbumTarget | null>(null);
  const [albums, setAlbums] = useState<AlbumSummary[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const qc = useQueryClient();

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<AlbumTarget>).detail;
      if (!detail?.ids?.length && !detail?.path) return;
      setTarget(detail);
      setName(detail.title.slice(0, 120));
      setError(null);
      listAlbums().then(all => setAlbums(all.filter(album => !album.rules))).catch((err: Error) => { setAlbums([]); setError(err); });
    };
    window.addEventListener('nebulis:add-to-album', handler);
    return () => window.removeEventListener('nebulis:add-to-album', handler);
  }, []);

  if (!target) return null;

  /** The ids to add. A viewer that only knows the file asks the library what albums call it. */
  const idsToAdd = async (): Promise<string[]> => {
    if (target.ids) return target.ids;
    const images = await qc.fetchQuery({ queryKey: ['all-library-images'], queryFn: getAllLibraryImages });
    const id = images.find(image => image.path === target.path)?.albumImageId;
    if (!id) throw new Error(t('sharing.notInAlbum'));
    return [id];
  };

  const fits = (count: number, used: number) => {
    if (used + count > ALBUM_MAX_IMAGES) throw new Error(t('sharing.roomLeft', { count: ALBUM_MAX_IMAGES - used }));
  };

  const run = async (change: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await change();
      // The albums page may be open behind this dialog, or cached: refresh its counts.
      await qc.invalidateQueries({ queryKey: ['albums'] });
      await qc.invalidateQueries({ queryKey: ['album'] });
      setTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setBusy(false);
    }
  };

  const addTo = (albumId: string) => run(async () => {
    const [ids, album] = await Promise.all([idsToAdd(), getAlbum(albumId)]);
    const added = ids.filter(id => !album.imageIds.includes(id));
    if (added.length === 0) return;
    fits(added.length, album.imageIds.length);
    await updateAlbum(albumId, { imageIds: [...album.imageIds, ...added], coverImageId: album.coverImageId ?? added[0] });
  });

  const createWith = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const ids = await idsToAdd();
      fits(ids.length, 0);
      await createAlbum({ title: name.trim() || t('sharing.newAlbumNamed'), imageIds: ids, coverImageId: ids[0] });
    });
  };

  return (
    // Stacked: this opens from inside the picture viewer, which is itself a Modal.
    <Modal isOpen layer="stacked" onClose={() => setTarget(null)} title={t('sharing.addToAlbumTitle')} className="w-full max-w-md">
      <div className="rounded-3xl border border-slate-700 bg-slate-900 p-5">
        <h2 aria-hidden="true" className="font-display text-lg font-semibold text-slate-100">{t('sharing.addToAlbumTitle')}</h2>
        <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto">
          {albums.map(album => (
            <li key={album.id}>
              <button
                type="button"
                className="w-full rounded-xl border border-slate-700 px-3 py-2 text-left text-sm text-slate-200 hover:border-accent-500 disabled:opacity-50"
                disabled={busy}
                onClick={() => addTo(album.id)}
              >
                {album.title || t('sharing.untitled')}
                <span className="ml-2 text-slate-500">({album.imageCount})</span>
              </button>
            </li>
          ))}
        </ul>
        <ShareProblem error={error} />
        <form onSubmit={createWith} className="mt-4 flex gap-2">
          <input aria-label={t('sharing.albumName')} className={`${getInputClass(true)} min-w-0 flex-1`} value={name} maxLength={120} onChange={event => setName(event.target.value)} />
          <button type="submit" className={buttonClass('primary', 'md', true)} disabled={busy}>{t('sharing.newAlbum')}</button>
        </form>
        <div className="mt-3 flex justify-end">
          <button type="button" className={buttonClass('ghost', 'md', true)} onClick={() => setTarget(null)}>{t('sharing.cancel')}</button>
        </div>
      </div>
    </Modal>
  );
}
