import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { History } from 'lucide-react';
import { getScopeLog } from '../../lib/api/seestarScope';
import { formatDate } from '../../lib/formatLocale';
import { dateFromKey } from '../../lib/nightWindow';
import { isSavingLastRun, lastFinishedSession, mosaicPanelOf } from '../../lib/sessionHistory';

const POLL_MS = 30_000;

/** One line on Operate while the telescope is idle: the last finished session, and the way to the History tab. Nothing until there is one. */
export function LastSessionLine({ isDark, id, onOpen }: { isDark: boolean; id: string; onOpen: () => void }) {
  const { t } = useTranslation('settings');
  const log = useQuery({ queryKey: ['seestar-log', id], queryFn: () => getScopeLog(id), refetchInterval: POLL_MS, retry: false });
  const sessions = log.data?.sessions ?? [];
  const last = lastFinishedSession(sessions);
  if (!last || isSavingLastRun(sessions)) return null;
  return (
    <div className={`flex items-center gap-2 rounded-2xl border px-3 py-2 text-sm ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
      <History className={`h-4 w-4 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">
        {t('telescopeControl.history.last.line', { target: mosaicPanelOf(last.target)?.name ?? last.target, date: formatDate(dateFromKey(last.night), { month: 'short', day: 'numeric' }) })}
      </span>
      <button type="button" onClick={onOpen} className="shrink-0 font-semibold text-accent-500 transition hover:text-accent-400">
        {t('telescopeControl.history.last.view')}
      </button>
    </div>
  );
}
