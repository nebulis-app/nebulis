/**
 * Whether you can shoot this target tonight, and when in the year it is worth
 * shooting at all.
 *
 * This is the question the object page never answered. Everything it showed was
 * a record of the past: nights already captured and catalog numbers. The one
 * thing you come to an imaged target for, "can I add to this tonight?", meant
 * leaving for the Planner and searching for the object again. The Catalogs
 * modal already answers it for objects you have never shot; this brings the
 * same answer to the ones you have.
 *
 * Everything here is computed in the browser from the object's coordinates and
 * the active observing site, with no server round-trip.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import SunCalc from 'suncalc';
import { Eye, EyeOff, MapPin, Telescope } from 'lucide-react';
import { AltitudeChart } from '../AltitudeChart';
import { bandForObjectType } from '../../lib/filterBands';
import { SitePicker } from '../SitePicker';
import { Fact, FactGrid, PanelEmpty, SessionPanel } from '../ui/Panel';
import { computeAltitudeCurve, peakAltitude } from '../../lib/altaz';
import { computeBestImagingWindow } from '../../lib/bestImagingWindow';
import { nightWindowFor, plannerToday } from '../../lib/nightWindow';
import { windowPrefsOf } from '../../lib/imagingWindow';
import { useNowMinute } from '../../hooks/useNowMinute';
import { useTheme } from '../../hooks/useTheme';
import { getSites, type ObservingSite } from '../../lib/api/sites';
import { formatHm } from '../../lib/timeFormat';

interface Props {
  /** Decimal hours. Null when the catalog has no coordinates for this object. */
  raHours: number | null;
  /** Decimal degrees. */
  decDegrees: number | null;
  /** Catalog type. Decides how close the Moon may come: a narrowband target tolerates more of it. */
  objectType?: string | null;
  site: ObservingSite | null | undefined;
  /** The catalog entry or the site is still loading. `raHours` and `site` are empty then, and that must
   *  not read as "no coordinates for this object" or "set an observing site". */
  pending?: boolean;
  /** `card` is the standalone panel. `hero` is the compact glass version that
   *  stands on the object hero, which is dark in every theme. */
  variant?: 'card' | 'hero';
  /** Appended under the panel's own content, divided off: the object hero
   *  puts the filter guidance here so both planning answers share a panel. */
  children?: ReactNode;
}

function formatHoursMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

/** The surface the panel sits on: the shared card, or glass over the hero. */
function TonightShell({ hero, title, aside, footer, children }: {
  hero: boolean;
  title: string;
  aside?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { isDark } = useTheme();
  const footerBlock = footer
    ? <div className={`mt-4 border-t pt-4 ${hero ? 'border-white/10' : isDark ? 'border-slate-800' : 'border-slate-100'}`}>{footer}</div>
    : null;
  if (!hero) {
    return <SessionPanel title={title} icon={Telescope} aside={aside}>{children}{footerBlock}</SessionPanel>;
  }
  return (
    <section className="h-full rounded-2xl bg-white/[0.03] p-4 ring-1 ring-inset ring-white/[0.07]">
      <div className="mb-3 flex items-center gap-2">
        <Telescope className="h-3.5 w-3.5 shrink-0 text-slate-500" />
        <h2 className="text-[0.6875rem] font-medium text-slate-500">{title}</h2>
        {aside && <div className="ml-auto min-w-0">{aside}</div>}
      </div>
      {children}
      {footerBlock}
    </section>
  );
}

export function TonightPanel({ raHours, decDegrees, objectType, site: activeSite, pending = false, variant = 'card', children }: Props) {
  const { t } = useTranslation('library');
  const { isDark: themeDark } = useTheme();
  const hero = variant === 'hero';
  const isDark = hero || themeDark;
  const accentText = 'text-accent-500';

  // Previewing a different site here is local to this panel and never
  // touches the app-wide active site (Planner/Forecast) — you're asking "how
  // would this look from my dark-sky site tonight", not relocating yourself.
  const { data: sites = [] } = useQuery({ queryKey: ['sites'], queryFn: getSites });
  const [previewSiteId, setPreviewSiteId] = useState<string | null>(null);
  // ObjectDetail doesn't remount this panel when navigating between objects
  // (same route, just a changed :objectId param), so without this a preview
  // picked on one object would silently leak into the next. Render-phase reset
  // (not an effect) so the stale preview never renders for a frame.
  const [coordSeed, setCoordSeed] = useState(`${raHours},${decDegrees}`);
  if (coordSeed !== `${raHours},${decDegrees}`) {
    setCoordSeed(`${raHours},${decDegrees}`);
    setPreviewSiteId(null);
  }
  const site = (previewSiteId && sites.find(s => s.id === previewSiteId)) || activeSite;
  // The window follows the site being shown, preview included.
  const windowPrefs = useMemo(
    () => windowPrefsOf(site),
    [site?.darkness, site?.windowStartOffsetMin, site?.windowEndOffsetMin], // eslint-disable-line react-hooks/exhaustive-deps -- `site` changes identity on every refetch
  );

  const lat = site?.latitude ?? null;
  const lon = site?.longitude ?? null;
  const minAlt = site?.minAlt ?? 20;
  const siteTimezone = site?.timezone || undefined;
  const hasEverything = raHours != null && decDegrees != null && lat != null && lon != null;

  /**
   * Tonight, sampled across astronomical darkness only. Sampling the whole
   * noon-to-noon window instead would report a peak that happens in daylight,
   * which is true and useless.
   */
  const nowMs = useNowMinute();
  const tonight = useMemo(() => {
    if (!hasEverything) return null;
    const night = nightWindowFor(plannerToday(new Date(), siteTimezone), lat, lon, windowPrefs);
    if (!night) return { night: null, peakAtStart: false, peakAlt: null, peakAt: null, minutesAbove: 0, aboveUntil: null, underWay: false, peakOver: false };
    const underWay = nowMs > night.start.getTime() && nowMs < night.end.getTime();

    // The peak comes from the same function the chart below uses, over the same window (`peakWithin`), so the sentence
    // and the chart's caption always name one minute.
    const peak = peakAltitude(raHours, decDegrees, lat, lon, night.start, night.end);
    // Once it is dark only the hours still ahead count: the ones that are over cannot be imaged.
    let above = 0;
    let aboveUntil: Date | null = null;
    for (const s of computeAltitudeCurve(raHours, decDegrees, lat, lon, night.start, night.end, 1)) {
      if (s.alt < minAlt || (underWay && s.time.getTime() < nowMs)) continue;
      above += 1;
      aboveUntil = s.time;
    }
    // Already past its high point when the night starts, so it only sinks from there: "climbs to" would be wrong.
    const peakAtStart = !!peak && peak.time.getTime() - night.start.getTime() < 60_000;
    return { night, peakAtStart, peakAlt: peak?.alt ?? -90, peakAt: peak?.time ?? null, minutesAbove: above, aboveUntil, underWay, peakOver: underWay && !!peak && peak.time.getTime() < nowMs };
  }, [hasEverything, raHours, decDegrees, lat, lon, minAlt, siteTimezone, windowPrefs, nowMs]);

  // How lit the Moon is in the middle of tonight's darkness.
  const moonIllumination = useMemo(() => {
    if (!tonight?.night) return undefined;
    const middle = new Date((tonight.night.start.getTime() + tonight.night.end.getTime()) / 2);
    return SunCalc.getMoonIllumination(middle).fraction * 100;
  }, [tonight]);

  const season = useMemo(() => {
    if (!hasEverything) return null;
    return computeBestImagingWindow(raHours, decDegrees, lat, lon, minAlt, siteTimezone, windowPrefs);
  }, [hasEverything, raHours, decDegrees, lat, lon, minAlt, siteTimezone, windowPrefs]);

  if (pending && (raHours == null || decDegrees == null || lat == null || lon == null)) {
    return (
      <TonightShell hero={hero} title={t('objectDetail.tonightPanel.title')} footer={children}>
        <div className="h-16 animate-pulse rounded-xl bg-white/[0.04]" aria-hidden="true" />
      </TonightShell>
    );
  }

  if (raHours == null || decDegrees == null) {
    return (
      <TonightShell hero={hero} title={t('objectDetail.tonightPanel.title')} footer={children}>
        <PanelEmpty forceDark={hero}>
          {t('objectDetail.tonightPanel.noCoords')}
        </PanelEmpty>
      </TonightShell>
    );
  }

  if (lat == null || lon == null) {
    return (
      <TonightShell hero={hero} title={t('objectDetail.tonightPanel.title')} footer={children}>
        <PanelEmpty forceDark={hero}>
          <span className="inline-flex flex-wrap items-center gap-1">
            <MapPin className="h-3.5 w-3.5" />
            <Trans
              i18nKey="objectDetail.tonightPanel.setSite"
              ns="library"
              components={{
                1: <Link to="/settings?tab=sky" className="font-medium underline underline-offset-2" />,
              }}
            />
          </span>
        </PanelEmpty>
      </TonightShell>
    );
  }

  const peakAlt = tonight?.peakAlt ?? null;
  const peakAt = tonight?.peakAt ?? null;
  const noDarkness = tonight?.night === null;
  // Above the horizon at all is a different question from above the altitude
  // you would actually image at, and both are worth saying.
  const up = peakAlt != null && peakAlt > 0;
  const worthIt = tonight != null && tonight.minutesAbove > 0;

  const longSeason = season && season.months.filter(m => m.best).length > 6
    ? {
        top: season.months.reduce((a, b) => (b.usableHours > a.usableHours ? b : a)).label,
        except: season.months.filter(m => !m.best).map(m => m.label).join(', '),
      }
    : null;

  return (
    <TonightShell
      hero={hero}
      footer={hero ? undefined : children}
      title={t('objectDetail.tonightPanel.title')}
      aside={
        sites.length > 1 ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={`shrink-0 text-[0.6875rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              {t('objectDetail.tonightPanel.previewFrom')}
            </span>
            <SitePicker
              isDark={isDark}
              onDarkPanel
              accentText={accentText}
              sites={sites}
              currentSite={site ?? null}
              fallbackLabel={site?.name ?? t('objectDetail.tonightPanel.chooseSite')}
              onSelect={id => setPreviewSiteId(id)}
            />
          </div>
        ) : (
          <span className={`truncate text-[0.6875rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {site?.name}
          </span>
        )
      }
    >
      {/* When the hero stacks the panel full width (below the three-column
          breakpoint) it is wide and short: the picture on the left, the
          numbers and filter advice on the right, instead of a 380px chart in
          a card three times that wide. Narrow, it stays one column. */}
      <div className={hero ? '@[640px]:grid @[640px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] @[640px]:items-start @[640px]:gap-x-8' : undefined}>
      <div>
      <div className={`flex items-start gap-2 text-[0.8125rem] ${
        worthIt
          ? (isDark ? 'text-slate-200' : 'text-slate-800')
          : (isDark ? 'text-slate-400' : 'text-slate-500')
      }`}>
        {worthIt
          ? <Eye className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
          : <EyeOff className={`mt-0.5 h-4 w-4 shrink-0 ${isDark ? 'text-slate-600' : 'text-slate-300'}`} />}
        <p>
          {noDarkness ? (
            t('objectDetail.tonightPanel.noDarkness')
          ) : tonight?.peakOver && peakAt && peakAlt != null && peakAlt >= minAlt ? (
            <Trans
              i18nKey={worthIt ? 'objectDetail.tonightPanel.stillUp' : 'objectDetail.tonightPanel.overTonight'}
              ns="library"
              values={{ deg: Math.round(peakAlt), minAlt, time: formatHm(peakAt, site?.timezone), until: tonight.aboveUntil ? formatHm(tonight.aboveUntil, site?.timezone) : '' }}
              components={{
                1: <span className="font-semibold tabular-nums" />,
                3: <span className="font-semibold tabular-nums" />,
                5: <span className="font-semibold tabular-nums" />,
              }}
            />
          ) : worthIt && peakAt && peakAlt != null ? (
            // site's timezone, not the viewer's — a plan made for a remote site is read in that site's night
            <Trans
              i18nKey={tonight.peakAtStart ? 'objectDetail.tonightPanel.highestAtStart' : 'objectDetail.tonightPanel.climbsTo'}
              ns="library"
              values={{ deg: Math.round(peakAlt), time: formatHm(peakAt, site?.timezone) }}
              components={{
                1: <span className="font-semibold tabular-nums" />,
                3: <span className="font-semibold tabular-nums" />,
              }}
            />
          ) : up ? (
            t('objectDetail.tonightPanel.risesButLow', { minAlt })
          ) : (
            t('objectDetail.tonightPanel.belowHorizon')
          )}
        </p>
      </div>

      {!noDarkness && (
        <div className="mt-4">
          <AltitudeChart
            ra={raHours}
            dec={decDegrees}
            lat={lat}
            lon={lon}
            minAlt={minAlt}
            timeZone={site?.timezone}
            // The same window the sentence above reads its peak from.
            peakWithin={tonight?.night ?? undefined}
            // The chart draws onto the banner, so it needs the real theme: the hero
            // forces `isDark` for the panel chrome, but the light theme's soft banner is pale.
            isDark={hero ? themeDark : isDark}
            bare={hero}
            // The hero column is about 380px wide, so draw at that size
            // instead of shrinking a 560-unit drawing to two thirds.
            viewWidth={hero ? 380 : undefined}
            viewHeight={hero ? 96 : undefined}
            moonIllumination={moonIllumination}
            moonBand={bandForObjectType(objectType)}
            moonCaption
          />
        </div>
      )}
      </div>

      <div>
      <FactGrid className={`mt-4 border-t pt-4 ${hero ? 'border-white/10 @[640px]:mt-0 @[640px]:border-t-0 @[640px]:pt-0' : isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <Fact
          forceDark={hero}
          label={t('objectDetail.tonightPanel.aboveLabel', { minAlt })}
          value={worthIt
            ? tonight.underWay
              ? t('objectDetail.tonightPanel.timeLeft', { duration: formatHoursMinutes(tonight.minutesAbove) })
              : formatHoursMinutes(tonight.minutesAbove)
            : t(tonight?.underWay && peakAlt != null && peakAlt >= minAlt ? 'objectDetail.tonightPanel.noneLeft' : 'objectDetail.tonightPanel.noneTonight')}
          hint={t('objectDetail.tonightPanel.aboveHint', { siteName: site?.name ?? t('objectDetail.tonightPanel.thisSite') })}
        />
        <Fact
          forceDark={hero}
          // A run longer than half the year ("May to Feb") says nothing useful as a range, so it names the one month the
          // object is up longest instead. Its hint still names the months that are left out.
          label={t(longSeason ? 'objectDetail.tonightPanel.bestMonth' : 'objectDetail.tonightPanel.bestMonths')}
          value={longSeason
            ? longSeason.top
            : season?.windowStart
              ? (season.windowStart === season.windowEnd
                  ? season.windowStart
                  : t('objectDetail.tonightPanel.monthsRange', { start: season.windowStart, end: season.windowEnd }))
              : season && !season.everVisible ? t('objectDetail.tonightPanel.neverWellPlaced') : t('objectDetail.tonightPanel.unknown')}
          hint={longSeason
            ? longSeason.except
              ? t('objectDetail.tonightPanel.bestMonthHint', { months: longSeason.except })
              : t('objectDetail.tonightPanel.bestMonthAllYearHint')
            : t('objectDetail.tonightPanel.bestMonthsHint')}
        />
      </FactGrid>
      {hero && children && <div className="mt-4 border-t border-white/10 pt-4">{children}</div>}
      </div>
      </div>
    </TonightShell>
  );
}
