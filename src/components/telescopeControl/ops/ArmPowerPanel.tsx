/** The arm and the dark library: raise or fold the arm, and build darks. The heater is in the Dew heater card and reboot is in the power strip. Reads its state from the telemetry. */
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, Wrench } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { buttonClasses } from '../styles';
import { closeScopeArm, getDarkLibrary, openScopeArm, startDarkLibrary, stopDarkLibrary, type ScopeTelemetry } from '../../../lib/api/seestarScope';
import { SettingRow, Switch } from './settingsKit';

interface Props {
  isDark: boolean;
  id: string;
  telemetry: ScopeTelemetry;
  /** A capture, centering or plan is using the telescope, so the arm and power buttons wait. */
  busy: boolean;
  /** An admin may change the arm-close setting. */
  canEdit: boolean;
}

/** One control group on a single line: its name and current state on the left, its buttons on the right. */
function Row({ isDark, label, status, active = false, note, children }: { isDark: boolean; label: string; status: string; active?: boolean; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="py-3 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-[7rem]">
          <p className="text-sm font-medium">{label}</p>
          <p className={`flex items-center gap-1.5 text-xs ${active ? (isDark ? 'text-accent-400' : 'text-accent-700') : isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {active && <span className="h-1.5 w-1.5 rounded-full bg-accent-400" aria-hidden="true" />}
            {status}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
      </div>
      {note && <p className={`mt-2 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{note}</p>}
    </div>
  );
}

export function ArmPowerPanel({ isDark, id, telemetry, busy }: Props) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const s = (key: string) => t(`telescopeControl.scope.${key}`);
  // Null until the person touches the box: the box then follows the telescope's live mode, and closing sends nothing, so the server parks in
  // the mode the scope is in now. A box that was set once from an early reading used to send a stale answer and could flip the mode.
  const [eqChoice, setEqChoice] = useState<boolean | null>(null);
  const eqPark = eqChoice ?? telemetry.mount.eqMode === true;
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['seestar-telemetry', id] }); };

  const arm = useMutation({ mutationFn: (open: boolean) => (open ? openScopeArm(id) : closeScopeArm(id, eqChoice ?? undefined)), onSuccess: refresh });
  const darkKey = ['seestar-dark-library', id];
  const dark = useQuery({ queryKey: darkKey, queryFn: () => getDarkLibrary(id), refetchInterval: q => (q.state.data?.running ? 5000 : false), retry: false });
  const darkStart = useMutation({ mutationFn: () => startDarkLibrary(id), onSuccess: next => queryClient.setQueryData(darkKey, next) });
  const darkStop = useMutation({ mutationFn: () => stopDarkLibrary(id), onSuccess: next => queryClient.setQueryData(darkKey, next) });
  const { armClosed, eqMode } = telemetry.mount;

  return (
    <SessionPanel title={t('telescopeControl.ops.armPower.title')} icon={Wrench}>
      <div className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-200'}`}>
        <Row isDark={isDark} label={s('arm.label')} status={[armClosed === null ? null : armClosed ? s('arm.closed') : s('arm.open'), eqMode === null ? null : eqMode ? s('mode.eq') : s('mode.altAz')].filter(Boolean).join(' · ') || '-'}>
          <button type="button" className={buttonClasses(isDark)} disabled={busy || arm.isPending} onClick={() => arm.mutate(true)}>
            {arm.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {s('arm.openButton')}
          </button>
          <button type="button" className={buttonClasses(isDark)} disabled={busy || arm.isPending} onClick={() => arm.mutate(false)}>
            {s('arm.closeButton')}
          </button>
        </Row>

        <div className="py-1">
          <SettingRow isDark={isDark} label={s('arm.eqPark')}>
            <Switch isDark={isDark} label={s('arm.eqPark')} checked={eqPark} onChange={setEqChoice} />
          </SettingRow>
        </div>

        <Row
          isDark={isDark}
          label={s('dark.label')}
          status={dark.data === undefined ? '-' : dark.data.running ? s('dark.building') : s('dark.idle')}
          note={<>
            <span>{s('dark.warning')}</span>
            {dark.data?.message && <span role="status" className="mt-1 block opacity-80">{dark.data.message}</span>}
            {[darkStart.error, darkStop.error].map(err => err instanceof Error ? <span key={err.message} role="alert" className="mt-1 block text-red-500">{err.message}</span> : null)}
          </>}
        >
          {dark.data?.running ? (
            <button type="button" className={buttonClasses(isDark)} disabled={darkStop.isPending} onClick={() => darkStop.mutate()}>
              {darkStop.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {s('dark.stop')}
            </button>
          ) : (
            <button type="button" className={buttonClasses(isDark)} disabled={busy || darkStart.isPending} onClick={() => darkStart.mutate()}>
              {darkStart.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {s('dark.build')}
            </button>
          )}
        </Row>
        {arm.error && <p role="alert" className="pt-3 text-sm text-red-500">{arm.error.message}</p>}
      </div>
    </SessionPanel>
  );
}
