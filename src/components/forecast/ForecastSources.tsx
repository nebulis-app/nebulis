/** Where the numbers come from, with a link to each. Open-Meteo's license (CC BY 4.0) asks for the credit. */
import { useTranslation } from 'react-i18next';
import type { ForecastData } from '../../lib/api/planner';

/** Proper names, the same in every language. */
const CLOUD_MODELS = 'ECMWF, ICON, GFS, Météo-France, UK Met Office, GEM';

export function ForecastSources({ sources, isDark }: { sources: ForecastData['sources']; isDark: boolean }) {
  const { t } = useTranslation('forecast');
  const link = (href: string, label: string) => (
    <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-2">{label}</a>
  );
  return (
    <p className={`flex flex-wrap gap-x-4 gap-y-1 text-[0.6875rem] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
      {sources.weather && (
        <span>
          {t('forecastPage.sourceWeather')} {link('https://open-meteo.com/', 'Open-Meteo')} ({link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0')})
          {sources.clouds === 'six-models' && ` · ${CLOUD_MODELS}`}
        </span>
      )}
      {sources.haze === 'cams' && <span>{t('forecastPage.sourceHaze')} {link('https://atmosphere.copernicus.eu/', 'Copernicus (CAMS)')}</span>}
      {sources.seeing && <span>{t('forecastPage.sourceSeeing')} {link('https://www.7timer.info/', '7Timer')}</span>}
    </p>
  );
}
