/**
 * Setup for "Autofocus after going to a target". It is one setting for the whole install, not for this telescope: the server applies it to
 * every start from every telescope, page and app (autofocusPolicy.ts). The choice is saved as soon as it is made.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Focus } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { SettingRow, Switch } from './settingsKit';
import { getSettings, updateSettings } from '../../../lib/api/settings';

export function AutofocusPanel({ isDark, canEdit }: { isDark: boolean; canEdit: boolean }) {
  const { t } = useTranslation('settings');
  const a = (key: string) => t(`telescopeControl.ops.autofocus.${key}`);
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: 60_000 });
  const save = useMutation({
    mutationFn: (autofocusAfterGoto: boolean) => updateSettings({ autofocusAfterGoto }),
    onSuccess: data => {
      queryClient.setQueryData(['settings'], data);
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
  });
  const error = [save.error, settings.error].find((e): e is Error => e instanceof Error)?.message ?? null;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <SessionPanel title={a('title')} icon={Focus}>
      <div className="space-y-4">
        <p className={`text-xs ${muted}`}>{a('allScopes')}</p>
        {!canEdit && <p className={`text-xs ${muted}`}>{a('viewOnly')}</p>}
        {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
        <div className={`rounded-xl border ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <SettingRow isDark={isDark} label={a('label')} hint={a('hint')}>
            <Switch
              isDark={isDark}
              label={a('label')}
              checked={settings.data?.autofocusAfterGoto !== false}
              disabled={!canEdit || !settings.data || save.isPending}
              onChange={next => save.mutate(next)}
            />
          </SettingRow>
        </div>
      </div>
    </SessionPanel>
  );
}
