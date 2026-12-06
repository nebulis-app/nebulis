import type { TFunction } from 'i18next';

/** From this age on, the orbit data's age reads in days instead of hours. */
export const ORBIT_AGE_DAYS_FROM_H = 48;

/**
 * The age of the station's orbit data as one phrase ("5 h", "98 days"), so the passes warning, the source line and
 * the transits footnote all say it the same way.
 */
export function orbitAgeLabel(t: TFunction<'forecast'>, ageHours: number): string {
  return ageHours < ORBIT_AGE_DAYS_FROM_H
    ? t('issPasses.ageHours', { count: Math.max(0, Math.round(ageHours)) })
    : t('issPasses.ageDays', { count: Math.round(ageHours / 24) });
}
