/** The mount's tracking switch. It lives on Instruments (Pointing), not on the Operate Mount card: the telescope refuses it while it images. */
import { useTranslation } from 'react-i18next';
import { Tip } from '../../ui/Tip';
import { setSeestarTracking, type SeestarStatus } from '../../../lib/api/seestarControl';
import type { RunCommand } from '../MountPanel';

export interface TrackingControl {
  id: string;
  mount: SeestarStatus['mount'];
  disabled: boolean;
  run: RunCommand;
  imaging: boolean;
}

export function TrackingSwitch({ isDark, id, mount, disabled, run, imaging }: TrackingControl & { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const armClosed = mount.atPark === true;
  const on = mount.tracking === true;
  const hint = imaging
    ? t('telescopeControl.mount.lockedHint')
    : armClosed ? t('telescopeControl.mount.openArmFirst') : null;
  return (
    <Tip text={hint} describe={false}>
      <span className="inline-flex">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={t('telescopeControl.mount.tracking')}
          disabled={disabled || !mount.connected || imaging || armClosed}
          onClick={() => run(() => setSeestarTracking(id, !on))}
          className={`relative h-5.5 w-9.5 shrink-0 rounded-full transition disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'bg-accent-500' : isDark ? 'bg-slate-700' : 'bg-slate-300'}`}
        >
          <span className={`absolute left-0.5 top-0.5 h-4.5 w-4.5 rounded-full bg-white transition-transform ${on ? 'translate-x-4' : ''}`} />
        </button>
      </span>
    </Tip>
  );
}
