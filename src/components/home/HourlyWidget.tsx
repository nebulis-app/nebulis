import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { ObservingSite } from '../../lib/api/sites';
import { getSettings } from '../../lib/api/settings';
import { hoursInWindow, resolveImagingWindow } from '../../lib/forecastNights';
import { forecastHref } from '../../lib/forecastTab';
import { ImagingWindow } from '../forecast/ImagingWindow';
import type { HomeData } from './useHomeData';

/** The Forecast page's hour-by-hour table, in a widget. */
export function HourlyWidget({ data, site }: { data: HomeData; site: ObservingSite | null }) {
  const { t } = useTranslation('home');
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: Infinity });
  const tonight = data.forecast?.tonight;
  const window = tonight ? resolveImagingWindow(tonight) : null;

  // The same two-hour floor the table has, so the card says why instead of going blank.
  if (!tonight || !window || hoursInWindow(data.tableHours, window).length < 2) {
    return (
      <div className="flex h-full flex-col items-start justify-center gap-2 text-[0.6875rem] text-slate-500">
        <span>{!site ? t('hero.noSiteBody') : data.forecastLoading ? t('hero.loading') : data.forecastError ? t('hero.error') : t('widgets.hourly.empty')}</span>
        <Link to={site ? forecastHref('tonight') : '/settings?tab=sky&section=sites'} className="font-medium text-accent-500 hover:text-accent-400">
          {site ? t('widgets.weather.open') : t('hero.noSite')}
        </Link>
      </div>
    );
  }

  return (
    <ImagingWindow
      embedded
      hours={data.tableHours}
      tonight={tonight}
      timeZone={data.forecast?.timezone || site?.timezone}
      darkWindow={data.darkWindow}
      tempUnit={settings?.temperatureUnit ?? 'fahrenheit'}
      windUnit={settings?.windSpeedUnit ?? 'mph'}
      // The board recolors the dark classes for the light theme (`.light .home-board`), as for every widget.
      isDark
    />
  );
}
