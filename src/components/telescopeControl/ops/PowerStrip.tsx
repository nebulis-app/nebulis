/** Reboot and shut down, last on the Setup tab and apart from the everyday settings. Each needs a second press. */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Power } from 'lucide-react';
import { buttonClasses } from '../styles';
import { rebootScope, shutDownScope } from '../../../lib/api/seestarScope';

/** A button that needs a second press to go through, and forgets the first when focus leaves it. */
function ConfirmButton({ isDark, label, confirmLabel, run, disabled }: { isDark: boolean; label: string; confirmLabel: string; run: () => Promise<unknown>; disabled: boolean }) {
  const [armed, setArmed] = useState(false);
  const action = useMutation({ mutationFn: run, onSettled: () => setArmed(false) });
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        className={buttonClasses(isDark, armed ? 'danger' : 'neutral')}
        disabled={disabled || action.isPending}
        onClick={() => (armed ? action.mutate() : setArmed(true))}
        onBlur={() => setArmed(false)}
      >
        <Power className="h-4 w-4" aria-hidden="true" />
        {armed ? confirmLabel : label}
      </button>
      {action.isError && (
        <p role="alert" className="max-w-[16rem] text-xs text-red-500">
          {action.error instanceof Error ? action.error.message : String(action.error)}
        </p>
      )}
    </div>
  );
}

export function PowerStrip({ isDark, id, busy }: { isDark: boolean; id: string; busy: boolean }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const s = (key: string) => t(`telescopeControl.scope.${key}`);
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['seestar-telemetry', id] }); };
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-3 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}>
      <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('telescopeControl.ops.powerStrip.text')}</p>
      <div className="flex flex-wrap gap-2">
        <ConfirmButton isDark={isDark} label={s('power.reboot')} confirmLabel={s('power.confirmReboot')} run={() => rebootScope(id).then(refresh)} disabled={busy} />
        <ConfirmButton isDark={isDark} label={s('power.shutdown')} confirmLabel={s('power.confirmShutdown')} run={() => shutDownScope(id).then(refresh)} disabled={busy} />
      </div>
    </div>
  );
}
