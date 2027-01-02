/** What the scope has just told us: its own progress and error events, newest first. While there is nothing worth reading it is one slim row, not a card. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { useTheme } from '../../../hooks/useTheme';
import type { ScopeEvent } from '../../../lib/api/seestarScope';
import { useControlClock } from '../../../hooks/useControlClock';

const FAILED = new Set(['fail', 'error']);
/** The heartbeat of a running stack: one pair per frame. Hidden until asked for, so a night's worth does not bury the events that matter. */
const ROUTINE = new Set(['working', 'frame_complete']);

export function EventFeed({ events }: { events: ScopeEvent[] }) {
  const { clock } = useControlClock();
  const { t } = useTranslation('settings');
  const { isDark } = useTheme();
  const [showAll, setShowAll] = useState(false);
  const notable = events.filter(e => !(e.event === 'Stack' && e.state && ROUTINE.has(e.state)));
  const shown = showAll ? events : notable;
  const hidden = events.length - notable.length;
  const toggle = hidden > 0 && (
    <button type="button" onClick={() => setShowAll(v => !v)} className={`self-start rounded-lg px-2.5 py-1 text-xs font-medium ${isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
      {showAll ? t('telescopeControl.ops.log.showFewer') : t('telescopeControl.ops.log.showAll', { count: events.length })}
    </button>
  );

  if (shown.length === 0) {
    return (
      <section className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-5 py-3 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
        <Activity className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        <h2 className={`font-display text-[0.875rem] font-semibold tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('telescopeControl.ops.events.title')}</h2>
        <p className="min-w-[12rem] flex-1 text-sm opacity-70">{t(events.length === 0 ? 'telescopeControl.ops.events.empty' : 'telescopeControl.ops.events.routineOnly')}</p>
        {toggle}
      </section>
    );
  }

  return (
    <SessionPanel title={t('telescopeControl.ops.events.title')} icon={Activity}>
      <ol className="max-h-40 space-y-1 overflow-y-auto pr-1 font-display tabular-nums text-xs">
        {shown.map((e, i) => (
          <li key={`${e.at}-${i}`} className="flex gap-3">
            <time dateTime={e.at} className="shrink-0 text-slate-500">{clock(new Date(e.at))}</time>
            <span className="font-semibold">{e.event}</span>
            {e.state && <span className={FAILED.has(e.state) ? 'text-red-500' : 'opacity-70'}>{e.state}</span>}
            {e.detail && <span className="truncate opacity-70" title={e.detail}>{e.detail}</span>}
          </li>
        ))}
      </ol>
      {toggle && <div className="mt-3 flex">{toggle}</div>}
    </SessionPanel>
  );
}
