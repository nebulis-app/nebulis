/** Home's plain page header: the same title row as Library and Forecast, with the page's buttons. */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Crosshair, MapPin } from 'lucide-react';
import type { ObservingSite } from '../../lib/api/sites';
import type { HomeData } from './useHomeData';
import { formatDate } from '../../lib/formatLocale';
import { PageTitleRow } from '../ui/PageTitleRow';
import { buttonClass } from '../ui/buttonClass';
import { useTheme } from '../../hooks/useTheme';
import { useMediaQuery } from '../../hooks/useMediaQuery';

interface Props {
  data: HomeData;
  site: ObservingSite | null;
  /** The board's own buttons, so they share the page header. */
  boardControls: ReactNode;
  /** While the board is being arranged, its buttons are the only ones shown. */
  editing: boolean;
  /** Sits above the board, so it stays put while the tiles grow. */
  sizeControl: ReactNode;
}

export function HomeHeader({ data, site, boardControls, editing, sizeControl }: Props) {
  // Too many buttons to sit beside the title on a narrow screen; they go on their own line.
  const wide = useMediaQuery('(min-width: 900px)');
  const { t } = useTranslation(['home', 'common']);
  const { isDark } = useTheme();
  const tz = site?.timezone;
  const dateLabel = data.forecast?.tonight.sunset
    ? formatDate(new Date(data.forecast.tonight.sunset), { weekday: 'long', month: 'long', day: 'numeric', ...(tz ? { timeZone: tz } : {}) })
    : formatDate(new Date(), { weekday: 'long', month: 'long', day: 'numeric' });

  const actions = site ? (
    <>
      <Link to="/planner" className={buttonClass('primary', 'md', isDark)}>
        <Crosshair className="h-4 w-4" /> {t('hero.plan')} <ArrowRight className="h-4 w-4" />
      </Link>
    </>
  ) : (
    <Link to="/settings?tab=sky&section=sites" className={buttonClass('primary', 'md', isDark)}>
      <MapPin className="h-4 w-4" /> {t('hero.noSite')}
    </Link>
  );

  const emptyHint = !site
    ? t('hero.noSiteBody')
    : data.forecastLoading
      ? t('hero.loading')
      : data.forecastError
        ? t('hero.error')
        : undefined;

  const buttons = (
    <div className={`flex flex-wrap items-center gap-2 ${wide ? 'justify-end' : ''}`}>
      {boardControls}
      {!editing && actions}
    </div>
  );

  return (
    <div className="space-y-3">
      <PageTitleRow
        title={t('nav.home', { ns: 'common' })}
        isDark={isDark}
        showStats={false}
        stats={[]}
        emptyHint={emptyHint ?? (site ? `${site.name} · ${dateLabel}` : undefined)}
        actions={wide ? buttons : undefined}
      >
        {wide ? null : buttons}
      </PageTitleRow>

      {sizeControl}
    </div>
  );
}
