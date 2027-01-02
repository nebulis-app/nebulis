import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useSunWording } from '../objectMedia/solarObjectContext';
import { dateFromKey } from '../../lib/nightWindow';
import { formatDate } from '../../lib/formatLocale';
import type { neighborNights } from '../../lib/nightNextStep';

/** The object's night before this one and after it, in the banner. Nothing for an object with one night. */
export function NightStepper({ objectId, nights }: { objectId: string; nights: ReturnType<typeof neighborNights> }) {
  const { t } = useTranslation('observations');
  const sun = useSunWording();
  if (!nights || nights.total < 2) return null;

  const step = (to: string | null, name: string, before: ReactNode, after: ReactNode) => {
    const look = 'inline-flex h-8 items-center gap-1 rounded-lg px-2 pointer-coarse:h-11';
    if (!to) return <span role="link" aria-disabled="true" aria-label={name} className={`${look} text-white/30`}>{before}{after}</span>;
    const day = formatDate(dateFromKey(to), { month: 'short', day: 'numeric' });
    return (
      <Link
        to={`/observations/${encodeURIComponent(objectId)}/${to}`}
        aria-label={`${name}, ${day}`}
        className={`${look} text-white/80 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60`}
      >
        {before}<span className="hidden sm:inline">{day}</span>{after}
      </Link>
    );
  };
  return (
    <div className="flex items-center gap-1 text-[0.8125rem] tabular-nums">
      {step(nights.previous, t('observationDetail.nightPage.previous', sun), <ChevronLeft className="h-4 w-4" aria-hidden="true" />, null)}
      <span className="text-white/60">{t('observationDetail.nightPage.position', { index: nights.index, total: nights.total, ...sun })}</span>
      {step(nights.next, t('observationDetail.nightPage.next', sun), null, <ChevronRight className="h-4 w-4" aria-hidden="true" />)}
    </div>
  );
}
