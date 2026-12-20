/**
 * Sky Forecast.
 *
 * Tonight gets the whole top of the page: one rating, the Moon at its real
 * phase, the key times, and a ribbon that draws the night end to end on a
 * single time axis. Picking an hour on the ribbon opens its breakdown. The
 * nights ahead sit below as a short outlook.
 *
 * All scoring lives in lib/forecastScore so the hero, the ribbon, and the hour
 * detail can never disagree about what a number means.
 */
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient, skipToken } from '@tanstack/react-query';
import { AlertCircle, ChevronDown, RefreshCw, RotateCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getForecastForSite, type ForecastHour } from '../lib/api/planner';
import { getSettings } from '../lib/api/settings';
import { useTheme } from '../hooks/useTheme';
import { useActiveSite } from '../hooks/useActiveSite';
import { LocationPrompt } from '../components/LocationPrompt';
import { smoothHours, type DarkWindow } from '../lib/forecastScore';
import { TonightHero } from '../components/forecast/TonightHero';
import { ForecastHeader } from '../components/forecast/ForecastHeader';
import { HourDetail } from '../components/forecast/HourDetail';
import { ImagingWindow } from '../components/forecast/ImagingWindow';
import { LightPollutionPill } from '../components/forecast/LightPollutionPill';
import { NightOutlookCard } from '../components/forecast/NightOutlookCard';
import { EnsembleOutlook } from '../components/forecast/EnsembleOutlook';
import { SiteClimate } from '../components/forecast/SiteClimate';
import { SkyBackgroundTrend } from '../components/forecast/SkyBackgroundTrend';
import { IssPasses } from '../components/forecast/IssPasses';
import { IssTransits } from '../components/forecast/IssTransits';
import { RatingLegend } from '../components/ui/RatingLegend';
import { ForecastTabs } from '../components/forecast/ForecastTabs';
import { forecastPanelId, forecastTabId, useForecastTab } from '../lib/forecastTab';
import { hoursForNight, resolveImagingWindow } from '../lib/forecastNights';

export function ForecastPage() {
  const { t } = useTranslation('forecast');
  const { isDark, isNight, isSpace } = useTheme();
  // The ensemble outlook draws with the bright accent hex: the brand amber on a dark surface, the burnt amber on a pale one.
  const accent = isNight ? '#f87171' : isSpace ? '#a78bfa' : isDark ? '#fbbf24' : '#b45309';
  const subText = isDark ? 'text-slate-400' : 'text-slate-500';
  const queryClient = useQueryClient();
  const [selectedHour, setSelectedHour] = useState<ForecastHour | null>(null);
  const [tab, setTab] = useForecastTab();
  const [refreshing, setRefreshing] = useState(false);

  // temperatureUnit/windSpeedUnit are genuine app-wide preferences, not
  // per-site, so these stay on the legacy settings fetch.
  const { data: appSettings } = useQuery({ queryKey: ['settings'], queryFn: getSettings, staleTime: Infinity });
  const tempUnit = appSettings?.temperatureUnit ?? 'fahrenheit';
  const windUnit = appSettings?.windSpeedUnit ?? 'mph';

  // Coordinates/timezone/name come from the app's active site: the top-nav
  // picker owns the switch, and this page just reads it. See PlannerPage for
  // the same pattern and why it replaced the settings mirror.
  const {
    site: currentSite,
    siteId: effectiveSiteId,
    loading: sitesLoading,
  } = useActiveSite({ staleTime: 0, refetchInterval: 60_000 });

  const lat = currentSite?.latitude ?? null;
  const lon = currentSite?.longitude ?? null;
  const locationSet = lat !== null && lon !== null;

  // The open hour belongs to the site it was picked on. Switching location in
  // the header must not leave another place's numbers on screen. Adjusting
  // during render (rather than in an effect) avoids a flash of the old hour.
  const [hourSiteId, setHourSiteId] = useState(effectiveSiteId);
  if (hourSiteId !== effectiveSiteId) {
    setHourSiteId(effectiveSiteId);
    setSelectedHour(null);
  }

  const { data: forecast, isLoading, error } = useQuery({
    queryKey: ['forecast', effectiveSiteId],
    // skipToken (rather than `enabled` + a non-null assertion) disables the
    // query until a site with coordinates exists, with the id already narrowed.
    queryFn: effectiveSiteId != null && lat !== null && lon !== null
      ? () => getForecastForSite(effectiveSiteId)
      : skipToken,
    staleTime: 600_000,
  });

  const tz = forecast?.timezone || currentSite?.timezone || undefined;

  // Tonight's imaging window as the site's settings make it (astronomical night by default, nautical where it never
  // gets that dark), for the moon penalty and the hourly scoring. The server decides it, so this page, the Planner
  // and the alert never disagree. May be null at high latitudes in summer.
  // Memoised because it is a dependency of the ribbon's per-hour scoring.
  const darkWindow: DarkWindow | null = useMemo(() => {
    if (!forecast) return null;
    const win = resolveImagingWindow(forecast.tonight);
    return win ? { start: win.startMs, end: win.endMs } : null;
  }, [forecast]);

  // The window used to filter the hourly strip. When there's no astronomical or
  // nautical dark (e.g. high-latitude summer), fall back to the full
  // sunset→sunrise span so the hourly forecast is always shown.
  const hourlyWindow: DarkWindow | null = useMemo(() => {
    if (!forecast) return null;
    if (darkWindow) return darkWindow;
    const s = forecast.tonight.sunset;
    const e = forecast.tonight.sunrise;
    if (!s || !e) return null;
    return { start: new Date(s).getTime(), end: new Date(e).getTime() };
  }, [forecast, darkWindow]);

  // Filter the hourly data to the usable night window with a 1-hour buffer.
  const tonightHours = useMemo(
    () => smoothHours((forecast?.hourly || []).filter(h => {
      if (!hourlyWindow) return false;
      const t = new Date(h.time).getTime();
      return t >= hourlyWindow.start - 3600000 && t <= hourlyWindow.end + 3600000;
    })),
    [forecast, hourlyWindow],
  );

  // The outlook is the nights strictly after the one the hero shows. Key that
  // off the hero's own sunset, NOT nightRatings[0].date: when a cached forecast
  // was built before the early-morning rollover the two disagree (the ratings
  // key off a calendar-day string that's still yesterday, while the sun times
  // have already rolled to today), and dropping only nightRatings[0] then
  // leaves tonight in the list, duplicated with the hero.
  const heroNightKey = useMemo(() => {
    if (!forecast) return '';
    const d = new Date(forecast.tonight.sunset);
    if (Number.isNaN(d.getTime())) return forecast.nightRatings[0]?.date ?? '';
    // tz comes from the site record or the forecast response; a corrupted or
    // stale value (a site saved before timezone validation, a renamed IANA
    // zone) throws here and previously took down the whole page with no
    // recovery. Every other Intl.DateTimeFormat call in this codebase
    // guards the same way (see src/lib/altaz.ts, src/lib/timeFormat.ts,
    // server/lib/timezone.ts) — this was the one that didn't.
    try {
      // 'en-CA' is locale-invariant PARSING (its short date format is exactly
      // YYYY-MM-DD, used here as a lookup key), not display — see
      // src/lib/formatLocale.ts's header comment.
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(d);
    } catch {
      return forecast.nightRatings[0]?.date ?? '';
    }
  }, [forecast, tz]);
  const upcomingNights = forecast?.nightRatings.filter(n => !heroNightKey || n.date > heroNightKey) ?? [];

  const headerActions = locationSet && (
    <button
      onClick={async () => {
        if (!effectiveSiteId) return;
        setRefreshing(true);
        try {
          await queryClient.fetchQuery({
            queryKey: ['forecast', effectiveSiteId],
            queryFn: () => getForecastForSite(effectiveSiteId, true),
            staleTime: 0,
          });
        } catch { /* ignore */ }
        setRefreshing(false);
      }}
      disabled={refreshing || !effectiveSiteId}
      className={`flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-medium transition disabled:opacity-40 ${
        isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
      }`}
      title={t('forecastPage.refreshTitle')}
      aria-label={t('forecastPage.refresh')}
    >
      <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
      <span className="hidden sm:inline">{t('forecastPage.refresh')}</span>
    </button>
  );

  return (
    <div className="space-y-8">
      {/* Location not set — same empty state as Planner; persists to the default
          site. Gated on the site queries having resolved so this doesn't flash
          before the sites list loads. */}
      {!locationSet && !sitesLoading && (
        <LocationPrompt
          isDark={isDark}
          isNight={isNight}
          isSpace={isSpace}
          subText={subText}
          description={t('forecastPage.locationPromptDescription')}
          invalidateKeys={[['forecast']]}
        />
      )}

      {isLoading && locationSet && (
        <div className="flex items-center justify-center py-20">
          <RotateCw className="w-6 h-6 animate-spin text-accent-500" />
        </div>
      )}

      {error && (
        <div className={`text-center py-12 rounded-2xl border ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
          <AlertCircle className="w-10 h-10 mx-auto mb-3 text-danger-500/50" />
          <p className={isDark ? 'text-slate-400' : 'text-slate-500'}>
            {error instanceof Error ? error.message : t('forecastPage.loadFailed')}
          </p>
          <p className={`mt-2 text-sm ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('forecastPage.setLocationHint')}
          </p>
        </div>
      )}

      {forecast && (
        <>
        <ForecastHeader
          isDark={isDark}
          hours={tonightHours}
          moonIllumination={forecast.tonight.moonIllumination}
          timeZone={tz}
          darkWindow={darkWindow}
          upcomingNights={upcomingNights}
          actions={headerActions}
        />
        </>
      )}

      {/* One question at a time. The weather tabs need the forecast; the ensemble outlook, the site's own sky and the ISS
          are separate requests, so they show even when the detailed forecast could not be had. */}
      {locationSet && !isLoading && (
        <div className="space-y-6">
          <ForecastTabs active={tab} onChange={setTab} isDark={isDark} />
          <div role="tabpanel" id={forecastPanelId(tab)} aria-labelledby={forecastTabId(tab)} className="space-y-8">
            {tab === 'tonight' && forecast && (
              <>
                {tonightHours.length > 1 ? (
                  <TonightHero
                    hours={tonightHours}
                    tonight={forecast.tonight}
                    timeZone={tz}
                    darkWindow={darkWindow}
                    tempUnit={tempUnit}
                    selectedTime={selectedHour?.time ?? null}
                    onSelect={(h) => setSelectedHour(prev => (prev?.time === h.time ? null : h))}
                    lightPollution={<LightPollutionPill site={currentSite} />}
                  />
                ) : (
                  <div className={`rounded-2xl border p-6 text-sm ${
                    isDark ? 'bg-slate-900 border-slate-800 text-slate-500' : 'bg-white border-slate-200 text-slate-400'
                  }`}>
                    {t('forecastPage.noHourlyData')}
                  </div>
                )}

                {selectedHour && (
                  <HourDetail
                    hour={selectedHour}
                    moonIllumination={forecast.tonight.moonIllumination}
                    isDark={isDark}
                    onClose={() => setSelectedHour(null)}
                    tempUnit={tempUnit}
                    windUnit={windUnit}
                    timeZone={tz}
                    darkWindow={darkWindow}
                  />
                )}

                {/* The hour-by-hour table and what the colors mean: there when wanted, folded away otherwise. */}
                {tonightHours.length > 1 && (
                  <details className={`group rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
                    <summary className={`flex cursor-pointer list-none items-center justify-between px-5 py-4 font-display text-base font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                      {t('forecastPage.hourByHour')}
                      <ChevronDown className="h-4 w-4 transition group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    <div className="space-y-6 px-5 pb-5">
                      <ImagingWindow
                        hours={tonightHours}
                        tonight={forecast.tonight}
                        timeZone={tz}
                        darkWindow={darkWindow}
                        tempUnit={tempUnit}
                        windUnit={windUnit}
                        isDark={isDark}
                      />
                      <RatingLegend isDark={isDark} />
                    </div>
                  </details>
                )}
              </>
            )}

            {tab === 'ahead' && (
              <>
                {forecast && upcomingNights.length > 0 && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {upcomingNights.map(night => (
                      <NightOutlookCard
                        key={night.date}
                        night={night}
                        hours={hoursForNight(forecast.hourly, night.date, tz)}
                        isDark={isDark}
                        windUnit={windUnit}
                        timeZone={tz}
                      />
                    ))}
                  </div>
                )}
                <EnsembleOutlook siteId={effectiveSiteId} isDark={isDark} accent={accent} />
              </>
            )}

            {tab === 'site' && (
              <>
                <SkyBackgroundTrend siteId={effectiveSiteId} isDark={isDark} />
                <SiteClimate siteId={effectiveSiteId} isDark={isDark} />
              </>
            )}

            {tab === 'events' && (
              <>
                <IssPasses siteId={effectiveSiteId} isDark={isDark} timeZone={tz} />
                <IssTransits siteId={effectiveSiteId} isDark={isDark} timeZone={tz} />
              </>
            )}
          </div>
        </div>
      )}

      {forecast && (tab === 'tonight' || tab === 'ahead') && (
        <p className={`text-[0.6875rem] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {t('forecastPage.source', { sources: [forecast.sources.weather, forecast.sources.seeing].filter(Boolean).join(', ') })}
        </p>
      )}
    </div>
  );
}
