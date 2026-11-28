/** The dew heater's own controls: the switch, and whether closing the arm from Nebulis turns it off. Sits at the top of the Dew heater card. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { setScopeDewHeater, type ScopeTelemetry } from '../../../lib/api/seestarScope';
import { storedHeaterPower } from '../../../lib/scopeSettings';
import { getDewHeaterSettings, saveDewHeaterSettings } from '../../../lib/api/seestarControl';
import { DEW_HEATER_SETTINGS_KEY } from './helpers';
import { SettingRow, Switch } from './settingsKit';

export function HeaterControls({ isDark, id, telemetry, canEdit }: { isDark: boolean; id: string; telemetry: ScopeTelemetry; canEdit: boolean }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const s = (key: string) => t(`telescopeControl.scope.${key}`);
  const heaterOn = telemetry.settings.find(x => x.key === 'heater_enable')?.value;
  const heater = useMutation({
    mutationFn: (on: boolean) => setScopeDewHeater(id, on, storedHeaterPower()),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['seestar-telemetry', id] }); },
  });
  // Closing the arm from Nebulis switches the heater off. On unless someone turned it off.
  const heaterSettings = useQuery({ queryKey: DEW_HEATER_SETTINGS_KEY(id), queryFn: () => getDewHeaterSettings(id), retry: false });
  const offOnArmClose = heaterSettings.data?.config?.offOnArmClose;
  const saveArmClose = useMutation({
    mutationFn: (on: boolean) => saveDewHeaterSettings(id, { offOnArmClose: on }),
    onSuccess: next => queryClient.setQueryData(DEW_HEATER_SETTINGS_KEY(id), next),
  });
  const error = heater.error ?? saveArmClose.error;

  return (
    <div className="space-y-2">
      <div className={`divide-y rounded-xl border ${isDark ? 'divide-slate-800 border-slate-800' : 'divide-slate-200 border-slate-200'}`}>
        <SettingRow isDark={isDark} label={s('heater.label')}>
          <Switch isDark={isDark} label={s('heater.label')} checked={heaterOn === true} disabled={heater.isPending || typeof heaterOn !== 'boolean'} onChange={on => heater.mutate(on)} />
        </SettingRow>
        <SettingRow isDark={isDark} label={s('heater.offOnArmClose')}>
          <Switch
            isDark={isDark}
            label={s('heater.offOnArmClose')}
            checked={offOnArmClose === true}
            disabled={!canEdit || typeof offOnArmClose !== 'boolean' || saveArmClose.isPending}
            onChange={on => saveArmClose.mutate(on)}
          />
        </SettingRow>
      </div>
      {error && <p role="alert" className="text-xs text-red-500">{error.message}</p>}
    </div>
  );
}
