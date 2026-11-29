/**
 * Setup for the session log: how long the readings the server keeps while the telescope images are kept. The readings themselves are in
 * each session's details on the History tab, and recording by hand is switched on there. The choice is saved as soon as it is made.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { History } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { SettingRow } from './settingsKit';
import { LOG_KEEP_DAYS, getScopeLog, setScopeLogKeepDays, type LogKeepDays } from '../../../lib/api/seestarScope';
import { Select } from '../../ui/Select';

export function LogSettingsPanel({ isDark, id, canEdit }: { isDark: boolean; id: string; canEdit: boolean }) {
  const { t } = useTranslation('settings');
  const l = (key: string) => t(`telescopeControl.ops.log.${key}`);
  const queryClient = useQueryClient();
  const key = ['seestar-log', id] as const;
  const query = useQuery({ queryKey: key, queryFn: () => getScopeLog(id), retry: false });
  const keep = useMutation({
    mutationFn: (days: LogKeepDays) => setScopeLogKeepDays(id, days),
    onSuccess: ({ keepDays }) => queryClient.setQueryData(key, (old: typeof query.data) => (old ? { ...old, keepDays } : old)),
  });
  const error = query.error ?? keep.error;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <SessionPanel title={l('title')} icon={History}>
      <div className="space-y-4">
        <p className={`text-xs ${muted}`}>{l('settingsIntro')}</p>
        {error && <p role="alert" className="text-xs text-red-500">{error.message}</p>}
        <div className={`rounded-xl border ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <SettingRow isDark={isDark} label={l('keep.label')}>
            <Select
              aria-label={l('keep.label')}
              isDark={isDark} size="sm"
              value={query.data?.keepDays ?? 365}
              disabled={!canEdit || keep.isPending || !query.data}
              onChange={e => keep.mutate(Number(e.target.value) as LogKeepDays)}
            >
              {LOG_KEEP_DAYS.map(days => <option key={days} value={days}>{l(`keep.d${days}`)}</option>)}
            </Select>
          </SettingRow>
        </div>
        <p className={`text-xs ${muted}`}>{l('keep.note')}</p>
      </div>
    </SessionPanel>
  );
}
