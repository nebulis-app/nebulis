/**
 * The DWARF's own lights, over its live view: the status ring, and the battery level's four dots. Each button is lit while its
 * light is on, as the DWARF reports it, and pressing it switches that light. They are disabled until the DWARF says how they are.
 * Server side: server/lib/dwarfSchedule/liveControl.ts (POST /planned-sessions/dwarf-control/light).
 */
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Circle } from 'lucide-react';
import { dwarfControl, type DwarfCommand, type DwarfLight, type DwarfLiveStatus } from '../../lib/api/plannedSessions';
import { segment, segmentGroup } from '../filters/selection';
import { Tip } from '../ui/Tip';

interface Props {
  isDark: boolean;
  telescopeId: string;
  status: DwarfLiveStatus | null;
  /** Called with each order sent, so its refusal can be shown. */
  onSent: (command: DwarfCommand) => void;
}

/** The battery level light: four dots, one above the other. */
function BatteryDots({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" className={className}>
      {[4, 9.33, 14.67, 20].map(cy => <circle key={cy} cx="12" cy={cy} r="2" />)}
    </svg>
  );
}

export function DwarfLightButtons({ isDark, telescopeId, status, onSent }: Props) {
  const { t } = useTranslation('planner');
  const [busy, setBusy] = useState(false);

  const toggle = async (light: DwarfLight, on: boolean) => {
    setBusy(true);
    onSent('light');
    try { await dwarfControl.light(telescopeId, light, on); } catch { /* the refusal comes back in the status */ } finally { setBusy(false); }
  };

  const button = (light: DwarfLight, icon: (className: string) => ReactNode) => {
    const on = status?.lights[light] ?? null;
    const label = t(`dwarfLive.lights.${light}${on ? 'Off' : 'On'}`);
    const tone = on ? 'text-accent-400' : isDark ? 'text-slate-400' : 'text-slate-500';
    return (
      <Tip text={label} describe={false} className="inline-flex">
        <button type="button" aria-label={label} aria-pressed={on === true} disabled={status?.connected !== true || on === null || busy}
          onClick={() => void toggle(light, !on)} className={`${segment(isDark, false)} !w-8 !px-0`}>
          {icon(`h-5 w-5 ${tone}`)}
        </button>
      </Tip>
    );
  };

  return (
    <div role="group" aria-label={t('dwarfLive.lights.title')} className={segmentGroup(isDark)}>
      {button('ring', className => <Circle aria-hidden="true" strokeWidth={3} className={className} />)}
      {button('battery', className => <BatteryDots className={className} />)}
    </div>
  );
}
