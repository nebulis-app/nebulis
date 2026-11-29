/**
 * The telescope's own record of a night that Control imaged: each session with its readings, the same chart and event
 * list the Control History tab shows.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight, ExternalLink } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { formatClock, formatNumber } from '../../lib/formatLocale';
import { SessionLogDetail } from '../telescopeControl/ops/SessionLogDetail';
import type { ScopeLogSession } from '../../lib/api/seestarScope';

export function ScopeLogPanel({ sessions }: { sessions: ScopeLogSession[] }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  // The first session opens; the rest are one click, so a mosaic night of nine panels does not draw nine charts.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(sessions[0] ? [sessions[0].id] : []));
  const toggle = (id: string) => setOpen(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const card = `rounded-xl border ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {sessions.map(session => {
          const shown = open.has(session.id);
          const range = [session.startedAt, session.endedAt]
            .map(iso => (iso ? formatClock(new Date(iso)) : null))
            .filter(Boolean)
            .join(' - ');
          const figures = [
            // A run with no count of its own (a mosaic panel) uses the library's sub-frames in its time window, as History does.
            session.framesStacked != null
              ? t('observationDetail.scopeLog.stacked', { count: session.framesStacked, formatted: formatNumber(session.framesStacked) })
              : session.libraryFrames ? t('objectMedia.group.frames', { ns: 'library', count: session.libraryFrames }) : null,
            session.framesDropped ? t('observationDetail.scopeLog.dropped', { count: session.framesDropped, formatted: formatNumber(session.framesDropped) }) : null,
            (session.exposureS ?? session.libraryExposureS) != null ? `${session.exposureS ?? session.libraryExposureS}s` : null,
            session.filterName,
          ].filter(Boolean).join(' · ');
          return (
            <li key={session.id} className={card}>
              <button
                type="button"
                aria-expanded={shown}
                onClick={() => toggle(session.id)}
                className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              >
                <ChevronRight className={`h-4 w-4 shrink-0 transition-transform ${muted} ${shown ? 'rotate-90' : ''}`} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm font-semibold tabular-nums ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                    {[range, session.target].filter(Boolean).join(' · ')}
                  </span>
                  {figures && <span className={`block truncate text-xs ${muted}`}>{figures}</span>}
                </span>
              </button>
              {shown && (
                <div className={`border-t px-3 py-3 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                  <SessionLogDetail isDark={isDark} id={session.telescopeId} session={session} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {sessions[0] && (
        <Link
          to={`/control/${encodeURIComponent(sessions[0].telescopeId)}?tab=history`}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg text-xs font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'text-accent-400' : 'text-accent-600'}`}
        >
          {t('observationDetail.scopeLog.openHistory')}
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      )}
    </div>
  );
}
