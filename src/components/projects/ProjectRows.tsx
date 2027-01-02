import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { formatDate } from '../../lib/formatLocale';
import { dateFromKey } from '../../lib/nightWindow';

/** Picture, object, latest night, total time, action. Below the wide size the figures drop to a second line. */
const COLUMNS = 'grid grid-cols-[6rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 px-4 @3xl:grid-cols-[6rem_minmax(0,1fr)_11.5rem_9rem_8rem]';

/** The list both Projects tabs use: one panel, column headings once, a line between rows. */
export function ProjectTable({ children }: { children: ReactNode }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  return (
    <div className={`@container overflow-hidden rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
      {/* Read out with each figure instead, so these are for the eye only. */}
      <div aria-hidden="true" className={`${COLUMNS} hidden border-b py-2.5 text-xs @3xl:grid ${isDark ? 'border-slate-800 text-slate-400' : 'border-slate-100 text-slate-500'}`}>
        <span className="col-span-2">{t('columns.object')}</span>
        <span>{t('columns.latestNight')}</span>
        <span>{t('columns.totalTime')}</span>
      </div>
      <ul className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>{children}</ul>
    </div>
  );
}

interface RowProps {
  picture: ReactNode;
  name: string;
  to: string;
  /** Under the name: status, what the object is, goals. */
  children: ReactNode;
  /** The newest night's key, and the line under it. Without a night the row says so. */
  latestNight: string | undefined;
  nightsNote: string;
  totalTime: string;
  /** Under the time: the frames shot, or a goal. */
  timeNote: ReactNode;
  action: ReactNode;
}

/** One row. The whole of it opens `to`; the action button sits above that. */
export function ProjectRow({ picture, name, to, children, latestNight, nightsNote, totalTime, timeNote, action }: RowProps) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <li className={`relative py-3 ${COLUMNS} ${isDark ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}`}>
      {picture}
      <div className="col-span-2 min-w-0 space-y-1 @3xl:col-span-1">
        <Link
          to={to}
          className="font-display font-semibold hover:underline after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-accent-500"
        >
          {name}
        </Link>
        {children}
      </div>
      {latestNight ? (
        <>
          <div className="text-sm tabular-nums">
            <span className="sr-only">{t('columns.latestNight')} </span>
            <p className="font-semibold">{formatDate(dateFromKey(latestNight), { day: 'numeric', month: 'short', year: 'numeric' })}</p>
            <p className={`text-xs ${quiet}`}>{nightsNote}</p>
          </div>
          <div className="min-w-0 text-sm tabular-nums">
            <span className="sr-only">{t('columns.totalTime')} </span>
            <p className="font-semibold">{totalTime}</p>
            <div className={`text-xs ${quiet}`}>{timeNote}</div>
          </div>
        </>
      ) : (
        <p className={`col-span-2 text-xs ${quiet}`}>{t('loose.noNights')}</p>
      )}
      <div className="relative z-10 justify-self-end empty:hidden @3xl:empty:block">{action}</div>
    </li>
  );
}
