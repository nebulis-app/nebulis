import type { TFunction } from 'i18next';
import type { StackIdentity } from './api/stacks';
import { formatDate, formatNumber } from './formatLocale';

/** A night's date, `2026-12-07`, the way stacking dialogs write it. */
export const nightLabel = (night: string) => formatDate(new Date(`${night}T12:00:00`), { day: 'numeric', month: 'short', year: 'numeric' });

/** What tells a stack from the object's others: `LP, panel 1-2, Seestar S50`. */
export const stackLabel = (stack: StackIdentity, t: TFunction<'observations'>): string => [
  stack.filter ?? t('stackingExport.noFilter'),
  stack.panel ? t('stacking.panel', { panel: stack.panel }) : null,
  stack.rigLabel,
].filter(Boolean).join(', ');

/** `30 s`, or `10 s + 30 s` for a stack of both. Empty when no frame says. */
export const exposuresLabel = (exposures: { seconds: number | null }[]): string =>
  exposures.flatMap(e => (e.seconds === null ? [] : [`${formatNumber(e.seconds)} s`])).join(' + ');
