/**
 * Page header for the library: the title and the shape of the collection (how
 * many objects, how many observations, how recent) on one plain row, with no
 * banner behind it.
 *
 * The counts describe the whole library, so search and the type filters do not
 * move them. The telescope facet is a lens on the collection and does, which
 * `filteredLabel` says out loud.
 */
import { useTranslation } from 'react-i18next';
import { formatDate, formatNumber, formatRelativeDuration } from '../../lib/formatLocale';
import type { LibrarySummary } from '../../lib/librarySummary';
import { PageTitleRow, type HeaderStat } from '../ui/PageTitleRow';

interface Props {
  summary: LibrarySummary;
  isDark: boolean;
  /** Set when a telescope facet is active, so the counts read honestly. */
  filteredLabel: string | null;
  /** The list has not arrived (still loading, or failed). The summary is zeros then, and zero must not be
   *  read as "nothing imported yet". */
  pending: boolean;
}

/**
 * The most recent capture date, as something you read rather than parse.
 *
 * Answers the question the raw counts cannot: is any of this recent? A library
 * that has not grown in three months should say so plainly.
 */
function lastNightLabel(date: string, t: (key: string) => string): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  // Constructed local, not parsed from the ISO string: `new Date('2026-08-11')`
  // is UTC midnight and reads as the 10th west of Greenwich.
  const then = new Date(y, m - 1, d);
  const today = new Date();
  const days = Math.round(
    (new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - then.getTime())
    / 86_400_000,
  );
  // See objectStats.ts's nightsAgo for why 'Tonight'/'Yesterday'/'Last week'
  // stay short domain phrases while the numeric buckets go through
  // Intl.RelativeTimeFormat (via formatRelativeDuration).
  if (days <= 0) return t('libraryHero.lastObserved.tonight');
  if (days === 1) return t('libraryHero.lastObserved.yesterday');
  if (days < 7) return formatRelativeDuration(days, 'day');
  if (days < 14) return t('libraryHero.lastObserved.lastWeek');
  if (days < 60) return formatRelativeDuration(Math.round(days / 7), 'week');
  return formatDate(then, { month: 'short', year: 'numeric' });
}

export function LibraryHeader({ summary, isDark, filteredLabel, pending }: Props) {
  const { t } = useTranslation('library');
  const { objects, observations, lastSessionDate } = summary;

  const stats: HeaderStat[] = [
    { value: formatNumber(objects), label: t('libraryHero.stats.objects', { count: objects }) },
    { value: formatNumber(observations), label: t('libraryHero.stats.observations', { count: observations }) },
  ];
  if (lastSessionDate) stats.push({ value: lastNightLabel(lastSessionDate, t), label: t('libraryHero.lastObserved.label'), labelFirst: true });

  return (
    <PageTitleRow
      title={t('libraryHero.title')}
      nested
      hideTitle
      isDark={isDark}
      showStats={!pending && objects > 0}
      stats={stats}
      note={filteredLabel}
      emptyHint={!pending && objects === 0 ? t('libraryHero.emptyHint') : undefined}
    />
  );
}
