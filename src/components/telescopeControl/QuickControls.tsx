import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { setSeestarFilter, type SeestarStatus } from '../../lib/api/seestarControl';
import { setScopeDewHeater, type ScopeTelemetry } from '../../lib/api/seestarScope';
import { MICRO_LABEL, buttonClasses } from './styles';
import { storedHeaterPower } from '../../lib/scopeSettings';
import type { RunCommand } from './MountPanel';
import { Tip } from '../ui/Tip';

/** The firmware's own filter names, written the way the rest of the page writes things. Unknown names show as they are. */
const FILTER_LABELS: Record<string, string> = { dark: 'Dark', ircut: 'IR cut', lp: 'LP' };
const filterLabel = (name: string) => FILTER_LABELS[name.toLowerCase()] ?? name;

interface Props {
  isDark: boolean;
  id: string;
  status: SeestarStatus;
  /** What the telescope reports over its control channel; null without a connection key. The dew heater is read and set through it. */
  telemetry: ScopeTelemetry | null;
  /** A command is in flight, or the viewer cannot control the telescope. */
  disabled: boolean;
  run: RunCommand;
  /** Drop the card around the row, for sitting inside the Mount card, which carries the one border. */
  bare?: boolean;
  /** The telescope is imaging and refuses a filter change until it stops, so the buttons wait with the reason in a tooltip. */
  imaging?: boolean;
}

/**
 * The few things checked and flipped through a night, always on screen with their state: the filter, the dew heater and the gain.
 * Focus and autofocus live only in the rail's Focus tool beside the picture, so they are not on the page twice.
 */
export function QuickControls({ isDark, id, status, telemetry, disabled, run, bare = false, imaging = false }: Props) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const { filterWheel, camera, limits } = status;

  const heaterSetting = telemetry?.settings.find(x => x.key === 'heater_enable')?.value;
  // The telescope's own channel knows the heater; the status is the fallback.
  const heaterOn = typeof heaterSetting === 'boolean' ? heaterSetting : limits.dewHeaterSupported ? camera.dewHeaterOn : null;
  const heater = useMutation({
    mutationFn: (on: boolean) => setScopeDewHeater(id, on, storedHeaterPower()),
    // Flip the switch at once, the way a wall switch does. The telemetry poll used to be the only thing that moved it, so a command
    // that worked looked like it had not until the next reading came back.
    onMutate: async (on: boolean) => {
      const key = ['seestar-telemetry', id] as const;
      const statusKey = ['seestar-status', id] as const;
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<ScopeTelemetry>(key);
      if (previous) {
        queryClient.setQueryData<ScopeTelemetry>(key, {
          ...previous,
          settings: previous.settings.map(s => (s.key === 'heater_enable' ? { ...s, value: on } : s)),
        });
      }
      // Without telemetry the row falls back to the status's camera reading; move that too, so the switch is never the last thing to know.
      const previousStatus = queryClient.getQueryData<SeestarStatus>(statusKey);
      if (previousStatus) {
        queryClient.setQueryData<SeestarStatus>(statusKey, {
          ...previousStatus,
          camera: { ...previousStatus.camera, dewHeaterOn: on },
        });
      }
      return { previous, previousStatus };
    },
    onError: (_error, _on, context) => {
      if (context?.previous) queryClient.setQueryData(['seestar-telemetry', id], context.previous);
      if (context?.previousStatus) queryClient.setQueryData(['seestar-status', id], context.previousStatus);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['seestar-telemetry', id] });
      void queryClient.invalidateQueries({ queryKey: ['seestar-status', id] });
    },
  });

  const item = 'flex min-h-8 items-center gap-2 text-sm';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const label = `${MICRO_LABEL} ${muted}`;

  // One row on a wide column (filter, gain, then the heater switch at the end), wrapping only when the column is narrow.
  return (
    <section className={bare ? '' : `rounded-2xl border px-3 py-2 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`} aria-label={t('telescopeControl.quick.title')}>
      <h2 className="sr-only">{t('telescopeControl.quick.title')}</h2>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        {filterWheel.names.length > 0 && (
          <div className={item}>
            <span className={label}>{t('telescopeControl.quick.filter')}</span>
            <Tip text={imaging ? t('telescopeControl.quick.filterLocked') : null} describe={false}>
            <div className="flex flex-wrap gap-1" role="group" aria-label={t('telescopeControl.filter.title')}>
              {filterWheel.names.map((name, index) => {
                const active = filterWheel.position === index;
                return (
                  <button
                    key={name}
                    type="button"
                    disabled={disabled || !filterWheel.connected || (imaging && !active)}
                    aria-pressed={active}
                    className={`${buttonClasses(isDark, active ? 'selected' : 'neutral')} !px-2 !py-1 !text-xs`}
                    onClick={() => run(() => setSeestarFilter(id, index))}
                  >
                    {filterLabel(name)}
                  </button>
                );
              })}
            </div>
            </Tip>
          </div>
        )}
        {camera.connected && (
          <div className={item}>
            <span className={label}>{t('telescopeControl.quick.gain')}</span>
            <b className="font-display tabular-nums">{camera.gain ?? '-'}</b>
          </div>
        )}
        {heaterOn !== null && (
          <div className={`${item} ml-auto`}>
            <span>
              <span className={label}>{t('telescopeControl.quick.heater')}</span>{' '}
              {/* A state that is true right now: the amber word and dot (design reference). The switch beside it stays neutral. */}
              <span className={heaterOn ? 'inline-flex items-center gap-1.5 font-semibold text-accent-400' : muted}>
                {heaterOn && <span className="h-1.5 w-1.5 rounded-full bg-accent-400" aria-hidden="true" />}
                {heaterOn ? t('telescopeControl.camera.on') : t('telescopeControl.camera.off')}
              </span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={heaterOn}
              aria-label={t('telescopeControl.quick.heater')}
              disabled={disabled || telemetry === null || heater.isPending}
              onClick={() => heater.mutate(!heaterOn)}
              className={`relative h-5.5 w-9.5 shrink-0 rounded-full transition disabled:cursor-not-allowed disabled:opacity-40 ${isDark ? 'bg-slate-700' : 'bg-slate-300'}`}
            >
              <span className={`absolute left-0.5 top-0.5 h-4.5 w-4.5 rounded-full bg-white transition-transform ${heaterOn ? 'translate-x-4' : ''}`} />
            </button>
          </div>
        )}
        {heater.error && (
          <p role="alert" className="basis-full text-xs text-red-500">
            {heater.error instanceof Error ? heater.error.message : String(heater.error)}
          </p>
        )}
      </div>
    </section>
  );
}
