 
/**
 * The sky on the night of a session, for the hero: the object's altitude over
 * that night with the stretch you were imaging shaded, and the two things that
 * most often explain how the night went, cloud and Moon.
 *
 * A faint tint over the hero, which is dark in every theme, the same as the
 * object hero's Tonight panel: an eyebrow title like the one above the
 * object's name, and the chart blending into the gradient. The Details section below keeps the full weather table; this
 * is the part worth seeing next to the title.
 */
import { useTranslation } from 'react-i18next';
import { useSunWording } from '../objectMedia/solarObjectContext';
import { Telescope } from 'lucide-react';
import { AltitudeChart } from '../AltitudeChart';
import { cloudVerdict } from '../../lib/cloudVerdict';
import { useTheme } from '../../hooks/useTheme';

interface Props {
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
  /** The stretches the synced subframes show the telescope was actually
   *  capturing. Null when there are none to read, and the shading falls back
   *  to the span from `start` to `end`. */
  captureSpans: { start: Date; end: Date }[] | null;
  /** When the last frame was. Null when the session is a single moment. */
  end: Date | null;
  /** Already formatted "20:14 - 23:41". */
  timeRange: string | null;
  cloudCover: number | null | undefined;
  moonIllumination: number | null | undefined;
  minAlt?: number;
}

export function SessionNightPanel({
  raHours, decDegrees, lat, lon, timeZone, start, end, captureSpans, timeRange, cloudCover, moonIllumination, minAlt = 20,
}: Props) {
  const sun = useSunWording();
  const { t } = useTranslation('observations');
  const { isNight } = useTheme();

  // Mid-session is the fairest single moment to quote an altitude at.
  const focusAt = end && end > start ? new Date((start.getTime() + end.getTime()) / 2) : start;
  const verdict = cloudCover != null ? cloudVerdict(cloudCover, t, isNight) : null;

  return (
    <section className="rounded-2xl bg-white/[0.03] p-4 ring-1 ring-inset ring-white/[0.07]">
      <div className="mb-3 flex items-center gap-2">
        <Telescope className="h-3.5 w-3.5 shrink-0 text-white/40" />
        <h2 className="text-[0.6875rem] font-medium text-white/50">
          {t('observationDetail.nightPanel.title', sun)}
        </h2>
      </div>

      <AltitudeChart
        ra={raHours}
        dec={decDegrees}
        lat={lat}
        lon={lon}
        timeZone={timeZone}
        minAlt={minAlt}
        moonIllumination={moonIllumination ?? undefined}
        at={start}
        focusAt={focusAt}
        highlights={captureSpans ?? (end && end > start ? [{ start, end }] : undefined)}
        highlightTone={captureSpans ? 'green' : 'amber'}
        isDark
        bare
        viewWidth={380}
        viewHeight={96}
      />

      <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[0.75rem] text-white/70">
        {timeRange && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 ring-1 ring-inset ring-white/10 tabular-nums">
            <span className={`h-2 w-2 rounded-full ${captureSpans ? 'bg-emerald-400/70' : 'bg-amber-400/70'}`} aria-hidden="true" />
            {t('observationDetail.nightPanel.imaged', { range: timeRange })}
          </span>
        )}
        {verdict && cloudCover != null && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 ring-1 ring-inset ring-white/10">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: verdict.hex }} aria-hidden="true" />
            {t('observationDetail.nightPanel.cloud', { label: verdict.label, percent: Math.round(cloudCover) })}
          </span>
        )}
        {moonIllumination != null && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 ring-1 ring-inset ring-white/10 tabular-nums">
            {t('observationDetail.nightPanel.moon', { percent: Math.round(moonIllumination) })}
          </span>
        )}
      </div>
    </section>
  );
}
