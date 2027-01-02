import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getSeestarConditions, type SkyConditions } from '../../lib/api/seestarControl';
import { VitalTile } from './VitalTile';
import { formatHm } from '../../lib/timeFormat';
import { useControlClock } from '../../hooks/useControlClock';

interface Props {
  isDark: boolean;
  /** Telescope profile id. */
  id: string;
  /** Where the readings come from; a Seestar's control route unless given (an ASIAIR has its own). */
  load?: (id: string) => Promise<SkyConditions | null>;
}

const VERDICT_TONE = { ok: 'text-emerald-500', caution: 'text-amber-500', warning: 'text-red-500' } as const;
const DEW_TONE = { none: '', possible: '', likely: 'text-red-500' } as const;

function temperatureDelta(c: number, unit: string): string {
  return unit === 'celsius' ? `${c.toFixed(1)}°C` : `${(c * 1.8).toFixed(1)}°F`;
}

function windText(kmh: number, unit: string): string {
  return unit === 'kmh' ? `${Math.round(kmh)} km/h` : `${Math.round(kmh / 1.609344)} mph`;
}

/** The sky now at the observing site, in one row: cloud, dew, wind, seeing, the Moon and when the dark ends. The detail behind each is in its tooltip. */
export function ConditionsStrip({ isDark, id, load = getSeestarConditions }: Props) {
  const { zone } = useControlClock();
  const { t } = useTranslation('settings');
  const conditions = useQuery({
    queryKey: ['seestar-conditions', id],
    queryFn: () => load(id),
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
    retry: false,
  });
  const c: SkyConditions | null | undefined = conditions.data;
  if (!c) return null;

  const moon = c.moon;
  const moonValue = moon.up
    ? t('telescopeControl.conditions.moonUp', { illum: moon.illumination, alt: Math.round(moon.altitudeDeg) })
    : t('telescopeControl.conditions.moonDown', { illum: moon.illumination });
  const moonHint = moon.up && moon.separationDeg !== null && moon.verdict
    ? t('telescopeControl.conditions.moonSeparation', { sep: Math.round(moon.separationDeg), verdict: t(`telescopeControl.conditions.verdict.${moon.verdict}`) })
    : undefined;
  const hasSeeing = c.seeing !== null;
  // Judged when the conditions were last read, every five minutes, so a page left open changes over by itself.
  const darkOver = c.darkEnd != null && Date.parse(c.darkEnd) <= conditions.dataUpdatedAt;

  return (
    <section
      data-sky-body
      aria-label={t('telescopeControl.conditions.title')}
      // From sm up the tiles size to their words in one row, so a long one (the Moon) does not wrap inside an equal-width column.
      className="grid grid-cols-3 gap-x-1 pt-1 first:pt-0 sm:flex sm:flex-wrap sm:gap-x-4"
    >
      {/* This hour's forecast; the chart below averages the hours left tonight, so the two often differ. */}
      <VitalTile isDark={isDark} label={t('telescopeControl.conditions.clouds')} value={`${Math.round(c.cloudCover)}%`} tip={t('telescopeControl.conditions.cloudsTip')} />
      <VitalTile
        isDark={isDark}
        label={t('telescopeControl.conditions.dew')}
        value={t(`telescopeControl.conditions.dewRisk.${c.dewRisk}`)}
        tip={t('telescopeControl.conditions.dewMargin', { margin: temperatureDelta(c.dewMarginC, c.units.temperature), humidity: Math.round(c.humidity) })}
        tone={DEW_TONE[c.dewRisk]}
      />
      <VitalTile isDark={isDark} label={t('telescopeControl.conditions.wind')} value={windText(c.windKmh, c.units.wind)} />
      {/* Seeing comes from 7Timer's coarse model, so it reads quietly and says so, rather than standing as a verdict. */}
      {hasSeeing && (
        <VitalTile
          isDark={isDark}
          label={t('telescopeControl.conditions.seeing')}
          value={t(`telescopeControl.conditions.seeingLevels.${Math.round(c.seeing ?? 0)}`)}
          tip={t('telescopeControl.conditions.seeingNote')}
          tone={isDark ? 'text-slate-400' : 'text-slate-500'}
        />
      )}
      <VitalTile
        isDark={isDark}
        label={t('telescopeControl.conditions.moon')}
        value={moonValue}
        tip={moonHint}
        tone={moon.verdict ? VERDICT_TONE[moon.verdict] : undefined}
        className={hasSeeing ? 'col-span-2' : 'col-span-3'}
      />
      {c.darkEnd && (
        <VitalTile
          isDark={isDark}
          label={t(darkOver ? 'telescopeControl.conditions.darkEnded' : 'telescopeControl.conditions.darkUntil')}
          value={formatHm(new Date(c.darkEnd), c.timezone ?? zone)}
          tip={t(darkOver ? 'telescopeControl.conditions.darkEndedTip' : 'telescopeControl.conditions.darkUntilTip')}
        />
      )}
    </section>
  );
}
