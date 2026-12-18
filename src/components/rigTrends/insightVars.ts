import type { TFunction } from 'i18next';
import { formatDate } from '../../lib/formatLocale';
import type { Insight } from '../../lib/rigInsights';

/** An insight's values ready for its sentence: the maintenance kind named and the date written for the locale. */
export function insightVars(t: TFunction, i: Insight) {
  return {
    ...i.vars,
    ...(typeof i.vars.kind === 'string' ? { kind: t(`rigTrends.maintenance.kinds.${i.vars.kind}`) } : {}),
    ...(typeof i.vars.date === 'string' ? { date: formatDate(new Date(`${i.vars.date}T12:00:00`), { day: 'numeric', month: 'short', year: 'numeric' }) } : {}),
  };
}
