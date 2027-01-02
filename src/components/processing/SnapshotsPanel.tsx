import { useState } from 'react';
import { RADIO } from '../ui/radioClass';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Camera, RotateCcw, Trash2 } from 'lucide-react';
import { addSnapshot, deleteSnapshot, getSnapshots, type EditSnapshot, type Recipe } from '../../lib/api/imageEdits';
import { Button } from '../ui/Button';
import { HoldToCompare } from './HoldToCompare';

interface Props {
  imageId: string;
  recipe: Recipe;
  quiet: string;
  /** Puts a snapshot's settings back, as they were. */
  onRestore: (recipe: Recipe) => void;
  /** The snapshot to compare with, or null. Held, it replaces the picture. */
  against: EditSnapshot | null;
  onAgainst: (snapshot: EditSnapshot | null) => void;
  onHold: (holding: boolean) => void;
}

/** Keeps named copies of the settings, so a try can be undone and two tries can be held against each other. */
export function SnapshotsPanel({ imageId, recipe, quiet, onRestore, against, onAgainst, onHold }: Props) {
  const { t } = useTranslation('projects');
  const queryClient = useQueryClient();
  const key = ['image-edit-snapshots', imageId];
  const [name, setName] = useState('');
  const list = useQuery({ queryKey: key, queryFn: () => getSnapshots(imageId) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const add = useMutation({
    mutationFn: () => addSnapshot(imageId, name.trim() || t('edit.snapshotDefault', { number: (list.data?.length ?? 0) + 1 }), recipe),
    onSuccess: () => { setName(''); void refresh(); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteSnapshot(imageId, id),
    onSuccess: (_r, id) => { if (against?.id === id) onAgainst(null); void refresh(); },
  });
  const snapshots = list.data ?? [];

  return (
    <div className="space-y-2 border-t border-slate-500/20 pt-3">
      <h3 className="text-sm font-medium">{t('edit.snapshots')}</h3>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); add.mutate(); }}>
        <input
          value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder={t('edit.snapshotName')} aria-label={t('edit.snapshotName')}
          className="min-w-0 flex-1 rounded-xl border border-slate-500/30 bg-transparent px-2 py-1 text-sm"
        />
        <Button type="submit" variant="secondary" size="sm" disabled={add.isPending}>
          <Camera className="h-3.5 w-3.5" aria-hidden="true" />
          {t('edit.snapshotSave')}
        </Button>
      </form>
      {add.isError && <p role="alert" className="text-sm text-red-500">{t('edit.snapshotFailed')}</p>}
      {snapshots.length === 0 && <p className={`text-xs ${quiet}`}>{t('edit.snapshotNone')}</p>}
      <ul className="space-y-1">
        {snapshots.map(s => (
          <li key={s.id} className="flex items-center gap-1 text-sm">
            <label className="flex min-w-0 flex-1 items-center gap-2">
              <input type="radio" name="snapshot-against" className={RADIO} checked={against?.id === s.id} onChange={() => onAgainst(s)} aria-label={t('edit.snapshotCompareWith', { name: s.name })} />
              <span className="truncate">{s.name}</span>
            </label>
            <Button variant="ghost" size="sm" onClick={() => onRestore(s.recipe)} aria-label={t('edit.snapshotRestore', { name: s.name })}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="sm" onClick={() => remove.mutate(s.id)} aria-label={t('edit.snapshotDelete', { name: s.name })}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
      {against && (
        <>
          <HoldToCompare label={t('edit.holdSnapshot', { name: against.name })} onHold={onHold} />
          <button type="button" className={`text-xs underline ${quiet}`} onClick={() => onAgainst(null)}>{t('edit.snapshotStopCompare')}</button>
        </>
      )}
    </div>
  );
}
