/**
 * Page header for the Sky Forecast: the title, the two facts the panel below
 * does not say (how long until, or left of, the dark, and when the next decent
 * night is if tonight is not one), and the page's actions (Refresh).
 *
 * A plain row with no banner behind it. The forecast panel under it is the page.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ForecastHour, NightRating } from '../../lib/api/planner';
import type { DarkWindow } from '../../lib/forecastScore';
import { scoreNight } from '../../lib/plannerNight';
import { dateFromKey } from '../../lib/nightWindow';
import { formatDate } from '../../lib/formatLocale';
import { PageTitleRow } from '../ui/PageTitleRow';

/** A night at or above this is worth setting up for (the "Good" band). */
const GOOD_NIGHT_SCORE = 55;

/** Now in ms, refreshed once a minute, for the dark countdown. */
function useNowMs(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

interface Props {
  isDark: boolean;
  /** The hours the panel below draws, which decide tonight's score. */
  hours: ForecastHour[];
  moonIllumination: number;
  timeZone?: string;
  darkWindow: DarkWindow | null;
  /** The nights after tonight, for the "next good night" line. */
  upcomingNights: NightRating[];
  /** The page's own actions (Refresh), passed in already decided (only shown when a location is set). */
  actions?: ReactNode;
}

export function ForecastHeader({ isDark, hours, moonIllumination, timeZone, darkWindow, upcomingNights, actions }: Props) {
  const { t } = useTranslation('forecast');
  const now = useNowMs();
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
    const night = upcomingNights.find(n => n.score >= GOOD_NIGHT_SCORE);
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

  return (
    <PageTitleRow
      title={t('tonightHero.title')}
      isDark={isDark}
      showStats
      stats={[]}
      note={facts || undefined}
      actions={actions}
    />
  );
}
