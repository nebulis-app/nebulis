/**
 * One session's readings as trends: the server keeps battery, temperature, Wi-Fi, free space, pointing and frame counts every fifteen
 * seconds while the telescope images. Shown in the session details on the History tab.
 */
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTempUnit } from '../../../hooks/useTempUnit';
import { SessionChart } from './SessionChart';
import { formatNumber } from '../../../lib/formatLocale';
import { getScopeLogSession, type ScopeLogSession } from '../../../lib/api/seestarScope';
import { useControlClock } from '../../../hooks/useControlClock';

/** One session's chart, polar alignment and events. */
export function SessionLogDetail({ isDark, id, session }: { isDark: boolean; id: string; session: ScopeLogSession }) {
  const { clock, day } = useControlClock();
  const { t } = useTranslation('settings');
  const tempUnit = useTempUnit();
  const query = useQuery({ queryKey: ['seestar-log-session', id, session.id], queryFn: () => getScopeLogSession(id, session.id) });
  const l = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.ops.log.${key}`, options);
  if (query.isError) return <p role="alert" className="text-sm text-red-500">{query.error.message}</p>;
  if (!query.data) return <p className="text-sm opacity-70">{l('loading')}</p>;
  const { samples, targets, events } = query.data;
  const frames = samples.filter(s => s.framesStacked !== null).at(-1);
  return (
    <div className="space-y-3">
      <SessionChart isDark={isDark} session={session} samples={samples} targets={targets} events={events} tempUnit={tempUnit} />
      {session.polarTotalDeg !== null && (
        <p className="text-xs opacity-70">
          {l('polarStart', {
            total: `${formatNumber(session.polarTotalDeg, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}°`,
            when: session.polarAt ? `${day(new Date(session.polarAt), { month: 'short', day: 'numeric' })} ${clock(new Date(session.polarAt))}` : '-',
          })}
        </p>
      )}
      {events.length > 0 && (
        <details className="text-xs">
          <summary className={`cursor-pointer ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{l('events', { count: events.length })}</summary>
          <ol className="mt-2 max-h-40 space-y-1 overflow-y-auto pr-1 font-display tabular-nums">
            {events.map((e, i) => (
              <li key={`${e.at}-${e.event}-${i}`} className="flex gap-3">
                <time dateTime={e.at} className="shrink-0 text-slate-500">{clock(new Date(e.at))}</time>
                <span className="font-semibold">{e.event}</span>
                {e.state && <span className={e.state === 'fail' || e.state === 'error' ? 'text-red-500' : 'opacity-70'}>{e.state}</span>}
                {e.detail && <span className="truncate opacity-70" title={e.detail}>{e.detail}</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {frames && <p className="text-xs opacity-70">{l('frames', { stacked: formatNumber(frames.framesStacked ?? 0), taken: formatNumber(frames.framesTaken ?? 0) })}</p>}
    </div>
  );
}
