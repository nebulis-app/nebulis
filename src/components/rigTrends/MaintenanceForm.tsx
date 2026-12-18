/**
 * Write a maintenance entry for a rig: the day, what was done, and a note. From the rig's trends page, or from a night
 * (which then fills the day and keeps the night with the entry).
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, Wrench } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';
import { getInputClass } from '../ui/formClasses';
import { DateField } from '../ui/DateField';
import { localDateKey } from '../../lib/nightWindow';
import { listTelescopes } from '../../lib/api/telescopes';
import { MAINTENANCE_KINDS, addMaintenance, rigTrendsKey, type MaintenanceKind } from '../../lib/api/rigTrends';

const today = () => localDateKey(new Date());

export function MaintenanceForm({ telescopeId, night = null, onSaved }: {
  telescopeId: string;
  /** The night the entry is written from: it fills the day and stays with the entry. */
  night?: string | null;
  onSaved?: () => void;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [date, setDate] = useState(night ?? today());
  const [kind, setKind] = useState<MaintenanceKind>('cleaning');
  const [note, setNote] = useState('');
  const input = getInputClass(isDark);
  const save = useMutation({
    mutationFn: () => addMaintenance(telescopeId, { date, kind, note, night }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: rigTrendsKey(telescopeId) });
      setNote('');
      onSaved?.();
    },
  });

  return (
    <form
      className="space-y-2"
      data-testid="maintenance-form"
      onSubmit={e => { e.preventDefault(); if (date) save.mutate(); }}
    >
      <div className="flex flex-wrap gap-2">
        <DateField required value={date} onChange={setDate} aria-label={t('rigTrends.maintenance.date')} className="!w-44 !px-2 !py-1.5" />
        <Select size="sm" value={kind} onChange={e => setKind(e.target.value as MaintenanceKind)} aria-label={t('rigTrends.maintenance.kind')} className="w-auto">
          {MAINTENANCE_KINDS.map(k => <option key={k} value={k}>{t(`rigTrends.maintenance.kinds.${k}`)}</option>)}
        </Select>
      </div>
      <textarea
        value={note}
        onChange={e => setNote(e.target.value)}
        maxLength={2000}
        rows={2}
        placeholder={t('rigTrends.maintenance.notePlaceholder')}
        aria-label={t('rigTrends.maintenance.note')}
        className={`${input} !px-3 !py-2`}
      />
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={!date || save.isPending}
          className="inline-flex items-center gap-1.5 rounded-xl bg-action px-3 h-8 text-xs font-semibold text-action-ink transition hover:bg-action-hover disabled:opacity-60"
        >
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Wrench className="h-4 w-4" aria-hidden="true" />}
          {t('rigTrends.maintenance.add')}
        </button>
        {save.isError && <span role="alert" className="text-sm text-red-500">{t('rigTrends.maintenance.failed')}</span>}
      </div>
    </form>
  );
}

/** From a night: pick the rig (the night's, to start with), write the entry, and lead to the rig's trends. */
export function MaintenanceDialog({ isOpen, onClose, night, telescopeId }: {
  isOpen: boolean;
  onClose: () => void;
  night: string;
  telescopeId: string | null;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const telescopes = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes, enabled: isOpen });
  const [picked, setPicked] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const scope = picked ?? telescopeId ?? telescopes.data?.[0]?.id ?? null;
  const close = () => { setSaved(false); setPicked(null); onClose(); };
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <Modal isOpen={isOpen} onClose={close} title={t('rigTrends.maintenance.dialogTitle')} layer="stacked" backdropClassName="bg-black/70">
      <div className={`mx-4 w-full max-w-md space-y-4 rounded-3xl border p-6 ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white shadow-xl'}`}>
        <div className="flex items-center gap-3">
          <Wrench className="h-5 w-5 text-accent-500" aria-hidden="true" />
          <h3 className={`font-display text-lg font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('rigTrends.maintenance.dialogTitle')}</h3>
        </div>
        <p className={`text-sm ${muted}`}>{t('rigTrends.maintenance.dialogIntro')}</p>
        {(telescopes.data?.length ?? 0) > 1 && (
          <Select size="sm" value={scope ?? ''} onChange={e => setPicked(e.target.value)} aria-label={t('rigTrends.telescope')}>
            {telescopes.data!.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        )}
        {saved && scope && (
          <p role="status" className="text-sm text-emerald-500">
            {t('rigTrends.maintenance.saved')}{' '}
            <Link to={`/telescopes/${encodeURIComponent(scope)}/trends`} onClick={close} className="text-accent-500 hover:underline">{t('rigTrends.open')}</Link>
          </p>
        )}
        {scope && <MaintenanceForm key={scope} telescopeId={scope} night={night} onSaved={() => setSaved(true)} />}
        <div className="flex justify-end">
          <button type="button" onClick={close} className={`rounded-lg border px-3 py-1.5 text-sm ${isDark ? 'border-slate-700 text-slate-300' : 'border-slate-200 text-slate-600'}`}>{t('rigTrends.close')}</button>
        </div>
      </div>
    </Modal>
  );
}
