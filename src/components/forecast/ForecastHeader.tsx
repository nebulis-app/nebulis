/**
 * Page header for the Sky Forecast: the title, its tabs, the two facts the panel below does not say (how long until,
 * or left of, the dark, and when the next decent night is if tonight is not one), and the page's actions (Refresh).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ForecastHour, NightRating } from '../../lib/api/planner';
import type { DarkWindow } from '../../lib/forecastScore';
import { scoreNight } from '../../lib/plannerNight';
import { dateFromKey } from '../../lib/nightWindow';
import { formatDate } from '../../lib/formatLocale';
import { GOOD_NIGHT_SCORE, nextGoodNight, nightRows } from '../../lib/nightRows';
import { useOutlook } from '../../hooks/useOutlook';
import { TAB_HEADER_RIGHT, TabbedPageHeader } from '../ui/TabbedPageHeader';

/** Now in ms, refreshed once a minute, for the dark countdown. */
function useNowMs(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

interface FactsProps {
  /** The hours the panel below draws, which decide tonight's score. */
  hours: ForecastHour[];
  moonIllumination: number;
  timeZone?: string;
  darkWindow: DarkWindow | null;
  /** For the "next good night" line, which reads the same rows as the list of nights ahead. */
  siteId: string | null;
  nightRatings: NightRating[];
  /** Tonight, YYYY-MM-DD. */
  tonightKey: string;
}

/** How long until, or left of, the dark, and when the next decent night is if tonight is not one. */
function ForecastFacts({ hours, moonIllumination, timeZone, darkWindow, siteId, nightRatings, tonightKey }: FactsProps) {
  const { t } = useTranslation('forecast');
  const now = useNowMs();
  const outlook = useOutlook(siteId).data?.nights ?? [];
  const tonightScore = scoreNight(hours, moonIllumination, timeZone, darkWindow, t)?.score ?? 0;

  const span = (ms: number) => {
    const total = Math.max(1, Math.round(ms / 60_000));
    const h = Math.floor(total / 60);
    const minutes = total % 60;
    return h > 0 ? t('tonightHero.duration', { hours: h, minutes }) : t('tonightHero.durationShort', { minutes });
  };

  let dark: string | null = null;
  if (darkWindow) {
    if (now < darkWindow.start) dark = t('tonightHero.darkIn', { time: span(darkWindow.start - now) });
    else if (now < darkWindow.end) dark = t('tonightHero.darkNow', { time: span(darkWindow.end - now) });
  }

  let next: string | null = null;
  if (tonightScore < GOOD_NIGHT_SCORE) {
    const night = nextGoodNight(nightRows(nightRatings, outlook, tonightKey), tonightKey)?.rating;
    next = night
      ? t('tonightHero.nextGoodNight', {
        day: formatDate(dateFromKey(night.date), { weekday: 'long' }),
        score: night.score,
      })
      : t('tonightHero.noGoodNight');
  }

  const facts = (dark || next) && (
    <span className="tabular-nums">
      {dark}
      {dark && next && ' · '}
      {next}
    </span>
  );

  return facts || null;
}

interface HeaderProps {
  isDark: boolean;
  tabs: ReactNode;
  /** Undefined until there is a forecast to say something about. */
  facts?: FactsProps;
  /** The page's own actions (Refresh), passed in already decided (only shown when a location is set). */
  actions?: ReactNode;
}

export function ForecastHeader({ isDark, tabs, facts, actions }: HeaderProps) {
  const { t } = useTranslation('forecast');
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <div className="space-y-2">
      <TabbedPageHeader title={t('tonightHero.title')} isDark={isDark} tabs={tabs}>
        <div className={TAB_HEADER_RIGHT}>
          {/* Four tabs leave room for the facts only on a wide window; below that they go under the rule. */}
          {facts && <p className={`hidden text-sm xl:block ${quiet}`}><ForecastFacts {...facts} /></p>}
          {actions}
        </div>
      </TabbedPageHeader>
      {facts && <p className={`hidden text-sm md:block xl:hidden ${quiet}`}><ForecastFacts {...facts} /></p>}
    </div>
  );
}
