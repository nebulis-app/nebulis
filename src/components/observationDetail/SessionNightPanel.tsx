/**
 * The sky on the night of a session, for the hero: the object's altitude over that night with the imaging shaded, and
 * the weather and Moon that most often explain how it went. The whole session is shaded lightly and the part whose
 * frames are in the library strongly, so a partly synced night does not read as a short one.
 */
import { useTranslation } from 'react-i18next';
import SunCalc from 'suncalc';
import { useSunWording } from '../objectMedia/solarObjectContext';
import { AltitudeChart } from '../AltitudeChart';
import { cloudVerdict } from '../../lib/cloudVerdict';
import { formatWind } from '../../lib/forecastScore';
import { moonSeparationAt } from '../../lib/moonProximity';
import { useTheme } from '../../hooks/useTheme';
import { useWindUnit } from '../../hooks/useWindUnit';
import type { SessionWeather } from '../../types';

export interface NightSky {
  /** Decimal hours. */
  raHours: number;
  /** Decimal degrees. */
  decDegrees: number;
  lat: number;
  lon: number;
  /** The site's zone, for the times on the chart. */
  timeZone?: string;
  /** When the first frame was taken. Picks the night. */
  start: Date;
  /** When the last frame was. Null when the session is a single moment. */
  end: Date | null;
}

interface Props {
  /** Null when the place, the time or the object's position is not known: the panel then has no chart. */
  sky: NightSky | null;
  /** When the sub-frames in the library were taken. Null when there are none. */
  captureSpans: { start: Date; end: Date }[] | null;
  /** The telescope imaged for longer than the frames in the library show. */
  partlySynced: boolean;
  weather: SessionWeather | null | undefined;
  tempUnit: 'celsius' | 'fahrenheit';
  moonIllumination: number | null | undefined;
  onAllConditions: () => void;
}

export function SessionNightPanel({ sky, captureSpans, partlySynced, weather, tempUnit, moonIllumination, onAllConditions }: Props) {
  const sun = useSunWording();
  const { t } = useTranslation('observations');
  const { isNight, isDark } = useTheme();
  const windUnit = useWindUnit();

  const end = sky?.end && sky.end > sky.start ? sky.end : null;
  // Mid-session is the fairest single moment to judge the altitude and the Moon at.
  const middle = sky ? (end ? new Date((sky.start.getTime() + end.getTime()) / 2) : sky.start) : null;

  let moon: string | null = null;
  if (sky && middle) {
    const lit = Math.round(SunCalc.getMoonIllumination(middle).fraction * 100);
    const { separation, moonUp } = moonSeparationAt(sky.raHours, sky.decDegrees, sky.lat, sky.lon, middle);
    moon = moonUp
      ? t('observationDetail.nightFacts.moonUp', { percent: lit, degrees: Math.round(separation) })
      : t('observationDetail.nightFacts.moonDown', { percent: lit });
  } else if (moonIllumination != null) {
    moon = t('observationDetail.nightPanel.moon', { percent: Math.round(moonIllumination) });
  }

  const cloud = weather?.cloudCover;
  const facts = [
    cloud != null && { label: t('observationDetail.conditionsPanel.cloudCover'), value: `${cloudVerdict(cloud, t, isNight).label}, ${Math.round(cloud)}%` },
    weather?.temperature != null && {
      label: t('observationDetail.conditionsPanel.airTemp'),
      value: tempUnit === 'fahrenheit' ? `${Math.round(weather.temperature * 9 / 5 + 32)}°F` : `${Math.round(weather.temperature)}°C`,
    },
    weather?.windSpeed != null && { label: t('observationDetail.conditionsPanel.wind'), value: formatWind(weather.windSpeed, windUnit) },
    weather?.humidity != null && { label: t('observationDetail.conditionsPanel.humidity'), value: `${Math.round(weather.humidity)}%` },
  ].filter((f): f is { label: string; value: string } => !!f);

  const imaged = sky && end ? [{ start: sky.start, end }] : undefined;
  const legend = !imaged && !captureSpans ? []
    : partlySynced && captureSpans
      ? [{ strong: false, text: t('observationDetail.nightPage.imaged') }, { strong: true, text: t('observationDetail.nightPage.framesHere') }]
      : captureSpans
        ? [{ strong: true, text: t('observationDetail.nightPage.imagedAll') }]
        : [{ strong: false, text: t('observationDetail.nightPage.imaged') }];

  return (
    <section className="rounded-2xl bg-white/[0.03] p-4 ring-1 ring-inset ring-white/[0.07]">
      <h2 className="mb-2 text-[0.6875rem] font-medium text-white/50">
        {t('observationDetail.nightPanel.title', sun)}
      </h2>

      {sky && middle && (
        <>
          <AltitudeChart
            ra={sky.raHours}
            dec={sky.decDegrees}
            lat={sky.lat}
            lon={sky.lon}
            timeZone={sky.timeZone}
            minAlt={20}
            moonIllumination={moonIllumination ?? undefined}
            at={sky.start}
            focusAt={middle}
            highlights={partlySynced ? imaged : captureSpans ? undefined : imaged}
            highlightTone="green"
            strongHighlights={captureSpans ?? undefined}
            // The real theme: the chart draws onto the banner, which is pale on Light.
            isDark={isDark}
            bare
            viewWidth={380}
            viewHeight={96}
          />
          {legend.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.6875rem] text-white/70">
              {legend.map(({ strong, text }) => (
                <li key={text} className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-3 rounded-full ${isNight ? (strong ? 'bg-red-300' : 'bg-red-300/40') : strong ? 'bg-emerald-400/80' : 'bg-emerald-400/30'}`} aria-hidden="true" />
                  {text}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {facts.length > 0 ? (
        <dl className={`grid grid-cols-2 gap-x-3 gap-y-2.5 sm:grid-cols-4 ${sky ? 'mt-3 border-t border-white/10 pt-3' : 'mt-3'}`}>
          {facts.map(({ label, value }) => (
            <div key={label} className="min-w-0">
              <dt className="truncate text-[0.6875rem] text-white/50">{label}</dt>
              <dd className="mt-0.5 text-[0.8125rem] font-medium text-white/90 tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : <p className="mt-3 text-[0.8125rem] text-white/60">{t('observationDetail.nightPage.noWeather')}</p>}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 text-xs text-white/70">
        <span className="tabular-nums">{moon}</span>
        <button
          type="button"
          onClick={onAllConditions}
          className="-mx-2 inline-flex min-h-8 items-center rounded-lg px-2 font-medium text-white/90 underline-offset-2 hover:underline pointer-coarse:min-h-11
            focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          {t('observationDetail.nightPage.allConditions')}
        </button>
      </div>
    </section>
  );
}
