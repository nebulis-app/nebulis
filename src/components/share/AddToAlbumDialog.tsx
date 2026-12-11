/**
 * "Add to album…" from an image's menu: put the processed image at the end of an album, or start a new album with it
 * (named after its object to start with). Albums are what Nebulis shares, from the Shares page.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Images, Loader2, Plus } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { useTheme } from '../../hooks/useTheme';
import { addToAlbum, createAlbum, listAlbums, type Album } from '../../lib/api/albums';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  processedImageId: string;
  /** The image as the owner knows it ("SHO final"). */
  title: string;
  /** What a new album is called to start with: the image's object ("Crescent Nebula"). */
  suggestedAlbum: string;
}

export function AddToAlbumDialog({ isOpen, onClose, processedImageId, title, suggestedAlbum }: Props) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const albums = useQuery({ queryKey: ['albums'], queryFn: listAlbums, enabled: isOpen });
  // Null until the owner types: each opening starts from the suggestion.
  const [typedName, setTypedName] = useState<string | null>(null);
  const name = typedName ?? suggestedAlbum;
  const [added, setAdded] = useState<string | null>(null);

  const done = (album: Album) => {
    void queryClient.invalidateQueries({ queryKey: ['albums'] });
    setAdded(album.title);
    setTypedName('');
  };
  const add = useMutation({ mutationFn: (id: string) => addToAlbum(id, processedImageId), onSuccess: done });
  const create = useMutation({ mutationFn: () => createAlbum({ title: name.trim(), imageIds: [processedImageId] }), onSuccess: done });
  const close = () => { setAdded(null); setTypedName(null); add.reset(); create.reset(); onClose(); };

  const card = isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200 shadow-xl';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const row = `flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition disabled:opacity-50 ${
    isDark ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
  }`;
  const field = isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900';

  return (
    <Modal isOpen={isOpen} onClose={close} title={t('album.addTitle')} layer="stacked" backdropClassName="bg-black/70">
      <div className={`mx-4 w-full max-w-md space-y-4 rounded-2xl border p-6 ${card}`} data-testid="add-to-album">
        <div className="flex items-center gap-3">
          <Images className="h-5 w-5 text-accent-500" aria-hidden="true" />
          <h3 className={`font-display text-lg font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('album.addTitle')}</h3>
        </div>
        <p className={`text-sm ${muted}`}>{t('album.addIntro', { title })}</p>
        {added && (
          <p role="status" className="flex flex-wrap items-center gap-1.5 text-sm text-emerald-500">
            <Check className="h-4 w-4" aria-hidden="true" />{t('album.added', { album: added })}
            <Link to="/albums" onClick={close} className="text-accent-500 hover:underline">{t('album.toAlbums')}</Link>
          </p>
        )}
        {albums.data?.length === 0 && <p className={`text-sm ${muted}`}>{t('album.none')}</p>}
        <div className="max-h-64 space-y-2 overflow-y-auto">
          {albums.data?.map(a => {
            const inIt = a.imageIds.includes(processedImageId);
            return (
              <button key={a.id} type="button" className={row} disabled={inIt || add.isPending} onClick={() => add.mutate(a.id)}>
                <span className="min-w-0 flex-1 truncate font-medium">{a.title}</span>
                <span className={`shrink-0 text-xs ${muted}`}>{inIt ? t('album.already') : t('album.count', { count: a.imageIds.length })}</span>
              </button>
            );
          })}
        </div>
        <div className="space-y-1">
          <span className={`text-xs font-semibold uppercase tracking-wide ${muted}`}>{t('album.newAlbum')}</span>
          <div className="flex gap-2">
            <input value={name} onChange={e => setTypedName(e.target.value)} maxLength={120} placeholder={t('album.newPlaceholder')}
              onKeyDown={e => { if (e.key === 'Enter' && name.trim()) create.mutate(); }}
              className={`min-w-0 flex-1 rounded-lg border px-3 py-2 text-sm ${field}`} data-testid="new-album-name" />
            <button type="button" onClick={() => create.mutate()} disabled={!name.trim() || create.isPending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent-500 px-3 py-1.5 text-sm font-semibold text-slate-900 transition hover:bg-accent-400 disabled:opacity-60">
              {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
              {t('album.create')}
            </button>
          </div>
        </div>
        {(add.isError || create.isError) && <p role="alert" className="text-sm text-red-500">{t('album.failed')}</p>}
        <div className="flex justify-end">
          <button type="button" onClick={close} className={`rounded-lg border px-3 py-1.5 text-sm ${isDark ? 'border-slate-700 text-slate-300' : 'border-slate-200 text-slate-600'}`}>{t('album.close')}</button>
        </div>
      </div>
    </Modal>
  );
}
