/**
 * Setup for the focus guard: how far the stars may soften before it refocuses, and how patient it is when a focus fails. The guard itself
 * is switched on from the mission card when imaging starts; these are the numbers it works to. Each is saved as soon as it is changed.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ScanSearch } from 'lucide-react';
import {
  getFocusGuardSettings, resetFocusGuardSettings, saveFocusGuardSettings, type FocusGuardConfig, type FocusGuardSettings,
} from '../../../lib/api/seestarControl';
import { AutomationCard } from './AutomationCard';
import { FOCUS_GUARD_SETTINGS_KEY } from './helpers';

const SECTIONS: ReadonlyArray<{ id: 'trigger' | 'retry' | 'limits'; keys: ReadonlyArray<keyof FocusGuardConfig> }> = [
  { id: 'trigger', keys: ['softerPercent', 'confirmFrames', 'cooldownMin'] },
  { id: 'retry', keys: ['retries', 'retryWaitMin', 'maxRecoveryMin'] },
  { id: 'limits', keys: ['maxRefocuses'] },
];

export function FocusGuardPanel({ isDark, id, canEdit }: { isDark: boolean; id: string; canEdit: boolean }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const f = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.ops.focusGuard.${key}`, options);

  const settings = useQuery({ queryKey: FOCUS_GUARD_SETTINGS_KEY(id), queryFn: () => getFocusGuardSettings(id), retry: false });
  const accept = (next: FocusGuardSettings) => { queryClient.setQueryData(FOCUS_GUARD_SETTINGS_KEY(id), next); };
  const save = useMutation({ mutationFn: (change: Partial<FocusGuardConfig>) => saveFocusGuardSettings(id, change), onSuccess: accept });
  const reset = useMutation({ mutationFn: () => resetFocusGuardSettings(id), onSuccess: accept });
  const error = [save.error, reset.error, settings.error].find((e): e is Error => e instanceof Error)?.message ?? null;
  // An answer without the three parts (an older server, a proxy's error page read as JSON) is treated as no answer, not a crash that takes
  // the whole Setup tab down with it.
  const data = settings.data && settings.data.config && settings.data.defaults && settings.data.limits ? settings.data : undefined;

  return (
    <AutomationCard<keyof FocusGuardConfig>
      isDark={isDark}
      canEdit={canEdit}
      title={f('title')}
      icon={ScanSearch}
      intro={f('intro')}
      summary={data ? f('summary', { percent: data.config.softerPercent, max: data.config.maxRefocuses }) : null}
      sections={SECTIONS.map(section => ({ id: section.id, heading: f(`sections.${section.id}`), keys: section.keys }))}
      data={data}
      labelOf={key => f(`fields.${key}.label`)}
      hintOf={key => `${f(`fields.${key}.hint`)} ${f('default', { value: data?.defaults[key], unit: f(`fields.${key}.unit`, { defaultValue: '' }) })}`.trim()}
      unitOf={key => f(`fields.${key}.unit`, { defaultValue: '' })}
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
