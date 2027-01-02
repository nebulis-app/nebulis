import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, Layers } from 'lucide-react';
import { getBatch, startBatch, type EditSnapshot } from '../../lib/api/imageEdits';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';

interface Props { objectId: string; snapshots: EditSnapshot[]; quiet: string }

/** Processes every FITS picture of the object the same way, as Auto would or with one of the snapshots. */
export function BatchPanel({ objectId, snapshots, quiet }: Props) {
  const { t } = useTranslation('projects');
  const [use, setUse] = useState<string>('auto');
  const [jobId, setJobId] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: (format: 'jpeg' | 'png' | 'tiff') => startBatch(objectId, use === 'auto' || use === 'vivid' ? use : { snapshotId: use }, format),
    onSuccess: job => setJobId(job.id),
  });
  const job = useQuery({
    queryKey: ['image-edit-batch', jobId], enabled: !!jobId,
    queryFn: () => getBatch(jobId as string),
    refetchInterval: query => (query.state.data?.finished ? false : 1500),
  });
  const items = job.data?.items ?? [];
  const running = start.isPending || (!!jobId && !job.data?.finished);
  const done = items.filter(i => i.state === 'done').length;
  const failed = items.filter(i => i.state === 'failed').length;

  return (
    <div className="space-y-2 border-t border-slate-500/20 pt-3">
      <h3 className="text-sm font-medium">{t('edit.batch')}</h3>
      <p className={`text-xs ${quiet}`}>{t('edit.batchNote')}</p>
      <Select size="sm" value={use} onChange={e => setUse(e.target.value)} aria-label={t('edit.batchUse')}>
        <option value="auto">{t('edit.batchAuto')}</option>
        <option value="vivid">{t('edit.batchVivid')}</option>
        {snapshots.map(s => <option key={s.id} value={s.id}>{t('edit.batchSnapshot', { name: s.name })}</option>)}
      </Select>
      <div className="flex flex-wrap gap-1">
        <Button variant="secondary" size="sm" disabled={running} onClick={() => start.mutate('jpeg')}>
          {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Layers className="h-3.5 w-3.5" aria-hidden="true" />}
          {t('edit.batchJpeg')}
        </Button>
        <Button variant="secondary" size="sm" disabled={running} onClick={() => start.mutate('png')}>{t('edit.batchPng')}</Button>
        <Button variant="secondary" size="sm" disabled={running} onClick={() => start.mutate('tiff')}>{t('edit.batchTiff')}</Button>
      </div>
      {start.isError && <p role="alert" className="text-sm text-red-500">{t('edit.batchFailed')}</p>}
      {items.length > 0 && (
        <p role="status" className={`text-sm ${failed > 0 ? 'text-red-500' : running ? quiet : 'text-emerald-500'}`}>
          {job.data?.finished ? t('edit.batchDone', { done, failed }) : t('edit.batchProgress', { done: done + failed, total: items.length })}
        </p>
      )}
    </div>
  );
}
