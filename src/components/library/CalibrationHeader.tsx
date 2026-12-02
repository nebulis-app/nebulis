/**
 * Page header for the Calibration Library: the title, the totals for the frames
 * being shown and the telescope they belong to, on one plain row with no banner
 * behind it, matching the Library, Gallery and Observations headers.
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatBytes } from '../../lib/utils';
import { formatNumber } from '../../lib/formatLocale';
import { PageTitleRow } from '../ui/PageTitleRow';

interface Props {
  isDark: boolean;
  /** There is nothing to count: nothing archived, the list is still loading, or it failed. Zeros would repeat
   *  what the panel below already says, and while loading they would claim an empty archive. */
  empty: boolean;
  totalFiles: number;
  totalBytes: number;
  frameTypeCount: number;
  /** The telescope picker, or the one telescope's name. */
  filter?: ReactNode;
}

export function CalibrationHeader({ isDark, empty, totalFiles, totalBytes, frameTypeCount, filter }: Props) {
  const { t } = useTranslation('library');

  return (
    <PageTitleRow
      title={t('calibrations.pageTitle')}
      isDark={isDark}
      showStats={!empty}
      stats={[
        { value: formatNumber(totalFiles), label: t('calibrations.stats.frames') },
        { value: formatBytes(totalBytes), label: t('calibrations.stats.totalSize') },
        { value: formatNumber(frameTypeCount), label: t('calibrations.stats.frameTypes', { count: frameTypeCount }) },
      ]}
      actions={filter}
    />
  );
}
