/**
 * Page header for one catalog board: the program's name, how much of it is
 * imaged, and the board's own actions, on the same plain row as every other
 * page header, with no banner behind it.
 *
 * The counts describe the whole program and do not move as the grid is
 * filtered; how many objects the current filters show is the toolbar's result
 * line. The type breakdown is a filter in the toolbar, not a figure here.
 */
import { Link } from 'react-router-dom';
import { Tip } from '../ui/Tip';
import { BookImage, Images, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '../../lib/formatLocale';
import { PageTitleRow } from '../ui/PageTitleRow';

interface Props {
  label: string;
  total: number;
  imagedCount: number;
  /** Part of imagedCount credited through another object's frame. */
  imagedInFrameCount?: number;
  isDark: boolean;
  /** Catalog slug, for the link to the user's own wall. */
  catalogId?: string;
  /** Null when the observer has no location set, or nothing is left to plan. */
  onPlan: (() => void) | null;
  /** A new book with the objects imaged in this catalog; null when none is. */
  bookHref?: string | null;
}

const ACTION_BTN = 'inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium ring-1 ring-inset transition-colors sm:px-4';

export function CatalogBoardHeader({
  label, total, imagedCount, imagedInFrameCount = 0, isDark, catalogId, onPlan, bookHref = null,
}: Props) {
  const { t } = useTranslation('catalogs');
  // Only the progress: what is left to image is the Remaining tab right below.
  const stats = [
    {
      value: `${formatNumber(imagedCount)} / ${formatNumber(total)}`,
      label: t('catalogBoard.imaged'),
      tip: imagedInFrameCount > 0 ? t('catalogBoard.inFrameNote', { count: imagedInFrameCount }) : undefined,
    },
  ];

  return (
    <PageTitleRow
      title={label}
      isDark={isDark}
      back={{ to: '/catalogs', label: t('catalogBoard.catalogs') }}
      showStats={total > 0}
      stats={stats}
      actions={(
        <>
          {catalogId && imagedCount > 0 && (
            <Tip text={t('catalogBoard.myCatalog', { label })} describe={false} className="inline-flex">
              <Link
                to={`/catalogs/${catalogId}/mine`}
                aria-label={t('catalogBoard.myCatalog', { label })}
                className={`${ACTION_BTN} ${
                  isDark
                    ? 'bg-slate-900/70 text-slate-200 ring-slate-700/60 hover:bg-slate-800'
                    : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-100'
                }`}
              >
                <Images className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">{t('catalogPanel.myCatalogShort')}</span>
              </Link>
            </Tip>
          )}
          {bookHref && (
            <Tip text={t('books.start.fromCatalog', { label })} describe={false} className="inline-flex">
              <Link
                to={bookHref}
                aria-label={t('books.start.fromCatalog', { label })}
                className={`${ACTION_BTN} ${
                  isDark
                    ? 'bg-slate-900/70 text-slate-200 ring-slate-700/60 hover:bg-slate-800'
                    : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-100'
                }`}
              >
                <BookImage className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">{t('books.start.button')}</span>
              </Link>
            </Tip>
          )}
          {onPlan && (
            <Tip text={t('catalogBoard.planTonightTitle', { label })} describe={false} className="inline-flex">
              <button
                type="button"
                onClick={onPlan}
                className={`${ACTION_BTN} bg-action text-action-ink ring-transparent hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60`}
              >
                <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('catalogBoard.planTonight')}</span>
              </button>
            </Tip>
          )}
        </>
      )}
    />
  );
}
