/**
 * What the night was like and where it was shot, under the title, with the observer's note. The fuller weather table and
 * the map stay in Session details at the foot of the page. The hero is dark in every theme, so text is white.
 */
import { useTranslation } from 'react-i18next';
import { CloudSun, MapPin, Moon, NotebookPen, Telescope } from 'lucide-react';
import SunCalc from 'suncalc';
import { useWindUnit } from '../../hooks/useWindUnit';
import { formatWind } from '../../lib/forecastScore';
import { moonSeparationAt } from '../../lib/moonProximity';
import { cloudVerdict } from '../../lib/cloudVerdict';
import { useTheme } from '../../hooks/useTheme';
import type { SessionWeather } from '../../types';

export interface NightFactsProps {
  weather: SessionWeather | null | undefined;
  tempUnit: 'celsius' | 'fahrenheit';
  /** The middle of the imaging, with where it was shot and what was shot, for the Moon. Null when any is unknown. */
  sky: { raHours: number; decDegrees: number; lat: number; lon: number; at: Date } | null;
  location: string | null;
  /** True when the telescope's own GPS decided the location, not a saved site. */
  fromTelescopeGps: boolean;
  note: string | null;
  onOpenNote: (() => void) | null;
  /** The night's hardware: tube, reducer, camera and filters (lib/opticalGear.ts). Absent or empty when none is known. */
  gear?: string[];
}

export function NightFacts({ weather, tempUnit, sky, location, fromTelescopeGps, note, onOpenNote, gear }: NightFactsProps) {
  const { t } = useTranslation('observations');
  const { isNight } = useTheme();
  const windUnit = useWindUnit();

  const temp = (c: number) => (tempUnit === 'fahrenheit' ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`);
  const cloud = weather?.cloudCover;
  const conditions = [
    cloud != null ? t('observationDetail.nightFacts.cloud', { label: cloudVerdict(cloud, t, isNight).label, percent: Math.round(cloud) }) : null,
    weather?.humidity != null ? t('observationDetail.nightFacts.humidity', { percent: Math.round(weather.humidity) }) : null,
    weather?.windSpeed != null ? t('observationDetail.nightFacts.wind', { speed: formatWind(weather.windSpeed, windUnit) }) : null,
    weather?.temperature != null ? temp(weather.temperature) : null,
  ].filter(Boolean).join(' · ');

  let moon: string | null = null;
  if (sky) {
    const lit = Math.round(SunCalc.getMoonIllumination(sky.at).fraction * 100);
    const { separation, moonUp } = moonSeparationAt(sky.raHours, sky.decDegrees, sky.lat, sky.lon, sky.at);
    moon = moonUp
      ? t('observationDetail.nightFacts.moonUp', { percent: lit, degrees: Math.round(separation) })
      : t('observationDetail.nightFacts.moonDown', { percent: lit });
  }

  const where = [location, fromTelescopeGps ? t('observationDetail.observedFromPanel.fromTelescopeGps') : null]
    .filter((v, i, all): v is string => !!v && all.indexOf(v) === i)
    .join(' · ');

  const rows = [
    { key: 'conditions', label: t('observationDetail.nightFacts.conditions'), icon: CloudSun, value: conditions },
    { key: 'moon', label: t('observationDetail.nightFacts.moon'), icon: Moon, value: moon },
    { key: 'where', label: t('observationDetail.nightFacts.location'), icon: MapPin, value: where },
    { key: 'gear', label: t('observationDetail.nightFacts.gear'), icon: Telescope, value: gear && gear.length > 0 ? gear.join(' · ') : null },
  ].filter(row => !!row.value);

  if (rows.length === 0 && !note) return null;

  return (
    <div className="space-y-3">
      {rows.length > 0 && (
        <dl className="space-y-1.5 text-[0.8125rem] text-white/70">
          {rows.map(({ key, label, icon: Icon, value }) => (
            <div key={key} className="flex items-start gap-2">
              <dt className="mt-0.5 shrink-0">
                <Icon className="h-3.5 w-3.5 text-white/40" aria-hidden="true" />
                <span className="sr-only">{label}</span>
              </dt>
              <dd className="min-w-0">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {note && onOpenNote && (
        <button
          type="button"
          onClick={onOpenNote}
          className="flex w-full max-w-prose items-start gap-2 rounded-xl bg-white/[0.04] px-3 py-2 text-left text-[0.8125rem] text-white/80
            ring-1 ring-inset ring-white/10 transition hover:bg-white/[0.07] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <NotebookPen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white/40" aria-hidden="true" />
          <span className="sr-only">{t('observationDetail.hero.sessionNotes')}</span>
          <span className="line-clamp-3 min-w-0 whitespace-pre-line">{note}</span>
        </button>
      )}
    </div>
  );
}
