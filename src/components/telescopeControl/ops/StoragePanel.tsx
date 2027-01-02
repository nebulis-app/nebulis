/**
 * Setup for what Nebulis copies from the telescope by itself after imaging: when a plan target finishes, when a manual run is stopped,
 * and whether sub-frames come along. The server does the syncing (`scopeAutoSync.ts`), so it carries on with no page open. Each switch
 * is saved as soon as it is changed.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { HardDrive } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { SettingRow, Switch } from './settingsKit';
import { SCOPE_SYNC_SETTINGS_KEY } from './helpers';
import {
  getScopeSyncSettings, saveScopeSyncSettings, type FrameSavingCheck, type ScopeSyncConfig, type ScopeSyncSettings,
} from '../../../lib/api/seestarControl';
import { useControlClock } from '../../../hooks/useControlClock';

const SWITCHES: ReadonlyArray<keyof ScopeSyncConfig> = ['syncAfterPlanTarget', 'syncAfterManualRun', 'syncSubFrames', 'keepFramesSaved', 'autoDeleteSubFrames'];
const OFF: ScopeSyncConfig = { syncAfterPlanTarget: false, syncAfterManualRun: false, syncSubFrames: false, keepFramesSaved: false, autoDeleteSubFrames: false };

export function StoragePanel({ isDark, id, canEdit }: { isDark: boolean; id: string; canEdit: boolean }) {
  const { dateTime } = useControlClock();
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const s = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.ops.storage.${key}`, options);

  const settings = useQuery({ queryKey: SCOPE_SYNC_SETTINGS_KEY(id), queryFn: () => getScopeSyncSettings(id), retry: false });
  const save = useMutation({
    mutationFn: (change: Partial<ScopeSyncConfig>) => saveScopeSyncSettings(id, change),
    onSuccess: (next: ScopeSyncSettings) => queryClient.setQueryData(SCOPE_SYNC_SETTINGS_KEY(id), next),
  });
  const error = [save.error, settings.error].find((e): e is Error => e instanceof Error)?.message ?? null;
  // An answer without a config (an older server, a proxy's error page read as JSON) is no answer: the labels stay, the switches wait.
  const config = settings.data?.config;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const box = `divide-y rounded-xl border ${isDark ? 'divide-slate-800 border-slate-800' : 'divide-slate-200 border-slate-200'}`;

  return (
    <SessionPanel title={s('title')} icon={HardDrive}>
      <div className="space-y-4">
        <p className={`text-xs ${muted}`}>{s('intro')}</p>
        {!canEdit && <p className={`text-xs ${muted}`}>{s('viewOnly')}</p>}
        {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
        <div className={box}>
          {SWITCHES.map(key => {
            const on = (config ?? OFF)[key];
            const label = s(`switches.${key}.label`);
            // An older server has no frame-saving check: its switch (and the newer auto-cleanup one) is not offered.
            if (key === 'keepFramesSaved' && config && config.keepFramesSaved === undefined) return null;
            if (key === 'autoDeleteSubFrames' && config && config.autoDeleteSubFrames === undefined) return null;
            return (
              <SettingRow key={key} isDark={isDark} label={label} hint={s(`switches.${key}.hint`)}>
                <Switch isDark={isDark} label={label} checked={on} disabled={!canEdit || !config || save.isPending} onChange={next => save.mutate({ [key]: next })} />
              </SettingRow>
            );
          })}
        </div>
        {config?.keepFramesSaved !== undefined && (
          <p className={`text-xs ${settings.data?.frameSaving?.outcome === 'failed' ? 'text-red-500' : muted}`} aria-live="polite">
            {frameSavingSentence(settings.data?.frameSaving ?? null, s, dateTime)}
          </p>
        )}
      </div>
    </SessionPanel>
  );
}

/** The last frame-saving check, in a sentence: when it ran, what was about to start, and what it found or did. */
function frameSavingSentence(check: FrameSavingCheck | null, s: (key: string, options?: Record<string, unknown>) => string, dateTime: (date: Date) => string): string {
  if (!check) return s('frameSaving.none');
  const when = dateTime(new Date(check.at));
  return s(`frameSaving.${check.outcome}`, { when, before: s(`before.${check.before}`), detail: (check.detail ?? '').replace(/[.\s]+$/, '') });
}
