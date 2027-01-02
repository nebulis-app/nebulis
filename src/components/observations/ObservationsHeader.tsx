/**
 * Header of the Nights tab of Observations: its totals (objects, observations,
 * nights, files, over what stretch of time) on one plain row. The lit tab
 * names the view, so the title is for screen readers only. Objects and
 * observations are the Library header's figures, with its words.
 */
import { useTranslation } from 'react-i18next';
import type { ObservationTotals } from '../../lib/observationStats';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { PageTitleRow, type HeaderStat } from '../ui/PageTitleRow';

interface Props {
  /** The observations have not arrived (loading, or the request failed). The totals are zero then, and
   *  zero must not be read as "nothing recorded yet": no counts, no empty message. */
  pending: boolean;
  totals: ObservationTotals;
  isDark: boolean;
  /** Whether the counts are narrowed by the telescope filter, which changes
   *  what the numbers honestly describe. */
  filteredLabel: string | null;
}

/** `YYYY-MM-DD` as "Mar 2024", for the span. */
function monthYear(date: string): string {
  const [y, m] = date.split('-').map(Number);
  if (!y || !m) return date;
  return formatDate(new Date(y, m - 1, 1), { month: 'short', year: 'numeric' });
}

export function ObservationsHeader({ pending, totals, isDark, filteredLabel }: Props) {
  const { t } = useTranslation('observations');
  const empty = totals.observations === 0 && totals.withoutPictures === 0;
  const hasData = !pending && !empty;

  let span: string | null = null;
  if (totals.firstDate && totals.lastDate) {
    const from = monthYear(totals.firstDate);
    const to = monthYear(totals.lastDate);
    span = from === to ? from : t('hero.spanRange', { from, to });
  }

  const stats: HeaderStat[] = [
    { value: formatNumber(totals.objects), label: t('hero.objects', { count: totals.objects }) },
    { value: formatNumber(totals.observations), label: t('hero.observations', { count: totals.observations }) },
    { value: formatNumber(totals.nights), label: t('hero.nights', { count: totals.nights }) },
  ];
  if (totals.files > 0) stats.push({ value: formatNumber(totals.files), label: t('hero.files'), wideOnly: true });

  const note = (span || filteredLabel) && [span, filteredLabel].filter(Boolean).join(' · ');

  return (
    <PageTitleRow
      title={t('hero.title')}
      isDark={isDark}
      nested
      hideTitle
      showStats={hasData}
      stats={stats}
      note={note || undefined}
      emptyHint={!pending && empty ? t('hero.emptyHint') : undefined}
    />
  );
}
