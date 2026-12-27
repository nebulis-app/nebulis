import type { TFunction } from 'i18next';
import type { StackIdentity, StackRun } from './api/stacks';
import { activeLocale, formatDate, formatNumber } from './formatLocale';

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

/** More nights than this are counted instead of listed. */
const MAX_LISTED_NIGHTS = 3;

/** A stack's nights in a few words: `Dec 7 and 9`, `Nov 30 and Dec 2`, or `6 nights`. The year only when it is not this one. */
export function nightsLabel(nights: string[], t: TFunction<'observations'>, thisYear = new Date().getFullYear()): string {
  if (nights.length === 0 || nights.length > MAX_LISTED_NIGHTS) return t('stacking.nights', { count: nights.length });
  const dates = [...nights].sort().map(n => new Date(`${n}T12:00:00`));
  const list = (items: string[]) => new Intl.ListFormat(activeLocale(), { type: 'conjunction' }).format(items);
  const format = new Intl.DateTimeFormat(activeLocale(), {
    day: 'numeric', month: 'short', ...(dates.some(d => d.getFullYear() !== thisYear) && { year: 'numeric' }),
  });
  const last = dates[dates.length - 1];
  if (dates.some(d => d.getMonth() !== last.getMonth() || d.getFullYear() !== last.getFullYear())) return list(dates.map(d => format.format(d)));
  // One month is written once, with all the days where the last one's day goes. German days carry a dot: `7. und 9. Dez.`
  const parts = format.formatToParts(last), at = parts.findIndex(p => p.type === 'day');
  const dot = parts[at + 1]?.value.startsWith('.') ? '.' : '';
  const days = list(dates.map((d, i) => `${d.getDate()}${i < dates.length - 1 ? dot : ''}`));
  return parts.map((p, i) => (i === at ? days : p.value)).join('');
}

/** Why a stack was not made, as the end of a sentence. */
export function failureReason(error: StackRun['error'], t: TFunction<'observations'>): string {
  const frames = error?.code === 'tooFewFrames' ? error.frames : undefined;
  if (!frames) return t(`stacking.error.${error?.code ?? 'internal'}`);
  // Unreadable files are the reason when they are most of what is missing. Otherwise the frames were read, and not good enough.
  if (frames.unreadable > 0 && frames.unreadable * 2 >= frames.total - frames.usable) return t('stacking.unreadable', { count: frames.unreadable });
  return frames.usable === 0 ? t('stacking.noneUsable') : t('stacking.someUsable', { usable: frames.usable, total: frames.total });
}
