import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useTheme } from '../../hooks/useTheme';
import { useSunWording } from '../objectMedia/solarObjectContext';
import { formatDuration } from '../../lib/captureMetrics';
import { formatObservationDate } from '../../lib/observationDisplay';
import type { Session } from '../../types';

/** The object's other nights as pictures, newest first, each opening its own page. */
export function OtherNights({ objectId, objectName, nights, max }: { objectId: string; objectName: string; nights: Session[]; max: number }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const sun = useSunWording();
  if (nights.length === 0) return null;
  const heading = t('observationDetail.nightPage.otherNights', { name: objectName, ...sun });
  return (
    <section aria-label={heading} className="min-w-0 space-y-2">
      <div className="flex items-center gap-2">
        <h3 className={`min-w-0 truncate text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{heading}</h3>
        {nights.length > max && (
          <Link
            to={`/object/${encodeURIComponent(objectId)}?view=nights`}
            className={`shrink-0 rounded-lg text-xs font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'text-accent-400' : 'text-accent-600'}`}
          >
            {t('observationDetail.nightPage.seeAll')}
          </Link>
        )}
      </div>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(160px,1fr))]">
        {nights.slice(0, max).map(night => (
          <li key={night.date} className="min-w-0">
            <Link
              to={`/observations/${encodeURIComponent(objectId)}/${night.date}`}
              className="group block rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            >
              <div className={`aspect-square overflow-hidden rounded-lg ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                {night.hasPicture !== false && (
                  <img
                    src={night.thumbnailUrl}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover transition group-hover:brightness-110"
                    onError={e => { e.currentTarget.style.display = 'none'; }}
                  />
                )}
              </div>
              <p className={`flex justify-between gap-2 px-0.5 pt-1.5 text-[0.6875rem] tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                <span className="truncate font-medium">{formatObservationDate(night.date)}</span>
                {!!night.integrationSec && <span className={`shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{formatDuration(night.integrationSec)}</span>}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
