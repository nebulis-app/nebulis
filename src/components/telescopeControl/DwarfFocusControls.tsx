/**
 * The telephoto focus buttons, shown right of the focus button above a DWARF's live view while it is selected: to infinity (the
 * position the DWARF keeps), one step up, the position, one step down, and the astro autofocus (it needs stars). A refusal shows
 * under the picture, with the other orders' (DwarfLiveControls).
 * Server side: server/lib/dwarfSchedule/liveControl.ts (POST /planned-sessions/dwarf-control/focus, focus-infinity, autofocus).
 */
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Infinity as InfinityIcon, Minus, Plus } from 'lucide-react';
import { dwarfControl, type DwarfCommand, type DwarfLiveStatus } from '../../lib/api/plannedSessions';
import { Button } from '../ui/Button';
import { Tip } from '../ui/Tip';

interface Props {
  isDark: boolean;
  telescopeId: string;
  status: DwarfLiveStatus | null;
  /** Called with each order sent, so its refusal can be shown. */
  onSent: (command: DwarfCommand) => void;
}

export function DwarfFocusControls({ isDark, telescopeId, status, onSent }: Props) {
  const { t } = useTranslation('planner');
  const [busy, setBusy] = useState(false);
  const connected = status?.connected === true;

  const run = async (command: DwarfCommand, order: () => Promise<unknown>) => {
    setBusy(true);
    onSent(command);
    try { await order(); } catch { /* the refusal comes back in the status */ } finally { setBusy(false); }
  };

  const button = (key: string, command: DwarfCommand, order: () => Promise<unknown>, content: ReactNode, iconOnly = true) => (
    <Tip text={t(key)} describe={false} className="inline-flex">
      <Button variant="secondary" aria-label={t(key)} className={iconOnly ? '!w-10 !px-0' : ''} disabled={!connected || busy} onClick={() => void run(command, order)}>
        {content}
      </Button>
    </Tip>
  );

  return (
    <div role="group" aria-label={t('dwarfLive.focus.title')} className="flex items-center gap-1.5">
      {button('dwarfLive.focus.infinity', 'focus', () => dwarfControl.focusInfinity(telescopeId), <InfinityIcon className="h-4 w-4" aria-hidden />)}
      {button('dwarfLive.focus.up', 'focus', () => dwarfControl.focus(telescopeId, 'up'), <Plus className="h-4 w-4" aria-hidden />)}
      <span aria-live="polite" aria-label={t('dwarfLive.focus.position')}
        className={`min-w-12 text-center text-sm font-medium tabular-nums ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
        {status?.focusPosition ?? '–'}
      </span>
      {button('dwarfLive.focus.down', 'focus', () => dwarfControl.focus(telescopeId, 'down'), <Minus className="h-4 w-4" aria-hidden />)}
      {button('dwarfLive.focus.autofocus', 'autofocus', () => dwarfControl.autofocus(telescopeId), 'AF', false)}
    </div>
  );
}
