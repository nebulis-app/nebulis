/**
 * Page header for the image gallery: the title, the totals for the whole
 * library, the sky map and Slideshow, on one plain row with no banner behind it.
 *
 * The sky map sits here because it answers the gallery's question on the sky itself: which of these objects are
 * up tonight, and what is left to shoot. It takes the place the planetarium idea had beside Slideshow, which
 * stays for the pictures themselves.
 *
 * The counts describe the whole gallery and do not move as the grid is
 * narrowed; how many images the current filters show is the results line under
 * the toolbar.
 */
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Clapperboard, Map as MapIcon } from 'lucide-react';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { PageTitleRow } from '../ui/PageTitleRow';
import type { GallerySummary } from './galleryUtils';

interface Props {
  summary: GallerySummary;
  isDark: boolean;
  onLaunchSlideshow: () => void;
  canLaunchSlideshow: boolean;
  /** The images have not arrived (loading, or the request failed). The summary is all zeros then, and that must
   *  not be shown as "0 images". */
  pending: boolean;
}

const ACTION = 'inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium ring-1 ring-inset transition-colors sm:px-4';
const actionTone = (isDark: boolean) =>
  isDark ? 'bg-slate-900/70 text-slate-200 ring-slate-700/60 hover:bg-slate-800' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-100';

/** `YYYY-MM-DD` as "Mar 2024". */
function monthYear(date: string): string | null {
  const [y, m] = date.split('-').map(Number);
  if (!y || !m) return null;
  return formatDate(new Date(y, m - 1, 1), { month: 'short', year: 'numeric' });
}

export function GalleryHeader({ summary, isDark, onLaunchSlideshow, canLaunchSlideshow, pending }: Props) {
  const { t } = useTranslation('library');
  const { t: tc } = useTranslation('common');

  const from = summary.firstDate ? monthYear(summary.firstDate) : null;
  const to = summary.lastDate ? monthYear(summary.lastDate) : null;
  const span = from && to ? (from === to ? from : t('galleryHero.spanRange', { from, to })) : null;

  return (
    <PageTitleRow
      title={tc('nav.gallery')}
      isDark={isDark}
      showStats={!pending && summary.total > 0}
      stats={[
        { value: formatNumber(summary.total), label: t('galleryHero.images', { count: summary.total }) },
        { value: formatNumber(summary.objects), label: t('galleryHero.objects', { count: summary.objects }) },
      ]}
      note={span}
      actions={(
        <>
          <Link
            to="/sky"
            aria-label={tc('nav.sky')}
            className={`${ACTION} ${actionTone(isDark)}`}
          >
            <MapIcon className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">{tc('nav.sky')}</span>
          </Link>
          {canLaunchSlideshow && (
            <button
              type="button"
              onClick={onLaunchSlideshow}
              aria-label={t('galleryHero.slideshow')}
              className={`${ACTION} ${actionTone(isDark)}`}
            >
              <Clapperboard className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t('galleryHero.slideshow')}</span>
            </button>
          )}
        </>
      )}
    />
  );
}
