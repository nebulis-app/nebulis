/**
 * Setup for the automatic dew heater: how close to the dew point the optics may get before it heats, when it stops, how far ahead it
 * looks and the battery floor. The guard itself is switched on from the mission card or the Run plan dialog. Each number is saved as soon
 * as it is changed. The heater's own switch, its power and "turn off when the arm closes" sit above the numbers (`HeaterControls`).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Thermometer } from 'lucide-react';
import { HeaterControls } from './HeaterControls';
import { useTempUnit } from '../../../hooks/useTempUnit';
import {
  getDewHeaterSettings, resetDewHeaterSettings, saveDewHeaterSettings, type DewHeaterConfig, type DewHeaterNumberKey, type DewHeaterSettings,
} from '../../../lib/api/seestarControl';
import { AutomationCard } from './AutomationCard';
import { DEW_HEATER_SETTINGS_KEY } from './helpers';
import type { ScopeTelemetry } from '../../../lib/api/seestarScope';


const SECTIONS: ReadonlyArray<{ id: 'trigger' | 'limits'; keys: ReadonlyArray<DewHeaterNumberKey> }> = [
  { id: 'trigger', keys: ['onMarginC', 'offMarginC', 'lookAheadMin', 'minOnMin'] },
  { id: 'limits', keys: ['batteryFloorPercent'] },
];

const isMargin = (key: DewHeaterNumberKey): boolean => key === 'onMarginC' || key === 'offMarginC';

export function DewHeaterPanel({ isDark, id, canEdit, telemetry }: { isDark: boolean; id: string; canEdit: boolean; telemetry?: ScopeTelemetry | null }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const f = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.ops.dewHeater.${key}`, options);
  const tempUnit = useTempUnit();

  const settings = useQuery({ queryKey: DEW_HEATER_SETTINGS_KEY(id), queryFn: () => getDewHeaterSettings(id), retry: false });
  const accept = (next: DewHeaterSettings) => { queryClient.setQueryData(DEW_HEATER_SETTINGS_KEY(id), next); };
  const save = useMutation({ mutationFn: (change: Partial<DewHeaterConfig>) => saveDewHeaterSettings(id, change), onSuccess: accept });
  const reset = useMutation({ mutationFn: () => resetDewHeaterSettings(id), onSuccess: accept });
  const error = [save.error, reset.error, settings.error].find((e): e is Error => e instanceof Error)?.message ?? null;
  // An answer without the three parts (an older server, a proxy's error page read as JSON) is treated as no answer, not a crash.
  const data = settings.data && settings.data.config && settings.data.defaults && settings.data.limits ? settings.data : undefined;
  // The margins are gaps in temperature, kept in whole °C on the server; in °F a gap is 1.8 times the number, so say it.
  const gap = (celsius: number) => (tempUnit === 'fahrenheit' ? `${(celsius * 1.8).toFixed(1)}°F` : `${celsius}°C`);

  return (
    <AutomationCard<DewHeaterNumberKey>
      isDark={isDark}
      canEdit={canEdit}
      title={f('title')}
      icon={Thermometer}
      lead={telemetry ? <HeaterControls isDark={isDark} id={id} telemetry={telemetry} canEdit={canEdit} /> : undefined}
      intro={f('intro')}
      summary={data ? f('summary', { on: gap(data.config.onMarginC), off: gap(data.config.offMarginC) }) : null}
      sections={SECTIONS.map(section => ({ id: section.id, heading: f(`sections.${section.id}`), keys: section.keys }))}
      data={data}
      labelOf={key => f(`fields.${key}.label`)}
      hintOf={key => `${f(`fields.${key}.hint`)} ${f('default', { value: data?.defaults[key], unit: f(`fields.${key}.unit`, { defaultValue: '' }) })}`.trim()}
      unitOf={key => f(`fields.${key}.unit`, { defaultValue: '' })}
      helperOf={(key, value) => (isMargin(key) && tempUnit === 'fahrenheit' ? `(${(value * 1.8).toFixed(1)}°F)` : undefined)}
      isLoading={settings.isPending}
      isPending={save.isPending || reset.isPending}
      error={error}
      viewOnlyText={f('viewOnly')}
      loadingText={f('loading')}
      resetText={f('reset')}
      adjustText={f('adjust')}
      hideText={f('hide')}
      onSave={(key, value) => save.mutate({ [key]: value })}
      onReset={() => reset.mutate()}
    />
  );
}
