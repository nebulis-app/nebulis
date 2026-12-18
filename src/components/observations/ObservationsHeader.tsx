/**
 * Header of the Nights tab of Observations: its totals (nights, objects,
 * sessions, files, over what stretch of time) on one plain row. The lit tab
 * names the view, so the title is for screen readers only.
 */
import { useTranslation } from 'react-i18next';
import type { ObservationTotals } from '../../lib/observationStats';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { PageTitleRow } from '../ui/PageTitleRow';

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
  const hasData = !pending && totals.sessions > 0;

  let span: string | null = null;
  if (totals.firstDate && totals.lastDate) {
    const from = monthYear(totals.firstDate);
    const to = monthYear(totals.lastDate);
    span = from === to ? from : t('hero.spanRange', { from, to });
  }

  const stats = [
    { value: formatNumber(totals.nights), label: t('hero.nights', { count: totals.nights }) },
    { value: formatNumber(totals.objects), label: t('hero.objects', { count: totals.objects }) },
    { value: formatNumber(totals.sessions), label: t('hero.sessions', { count: totals.sessions }) },
  ];
  if (totals.files > 0) stats.push({ value: formatNumber(totals.files), label: t('hero.files') });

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
      emptyHint={!pending && totals.sessions === 0 ? t('hero.emptyHint') : undefined}
    />
  );
}
