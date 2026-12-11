/**
 * Page header for the Catalogs hub: the title, how far along the whole set of
 * programs is, and the grid or list switch, on one plain row with no banner.
 *
 * The per-program progress lives on the panels below.
 */
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { BookImage, LayoutGrid, List } from 'lucide-react';
import { formatNumber } from '../../lib/formatLocale';
import { PageTitleRow } from '../ui/PageTitleRow';
import { segment, segmentGroup } from '../filters/selection';
import { buttonClass } from '../ui/buttonClass';

interface Props {
  isDark: boolean;
  /** Unique objects imaged across every selected program (payload deduped on
   *  the shared NGC id, so a target in two catalogs counts once). */
  imaged: number;
  /** Unique objects across every selected program. */
  total: number;
  /** False until every program's progress query has resolved. */
  loaded: boolean;
  /** The visible catalog with the highest share imaged (ties go to the larger one), or null before anything is imaged. */
  closest?: { label: string; pct: number } | null;
  layout: CatalogsLayout;
  onLayoutChange: (layout: CatalogsLayout) => void;
}

export type CatalogsLayout = 'grid' | 'list';

export function CatalogsHeader({
  isDark, imaged, total, loaded, closest = null, layout, onLayoutChange,
}: Props) {
  const { t } = useTranslation('catalogs');

  const stats = [
    { value: formatNumber(imaged), label: t('catalogsHero.imaged') },
    { value: formatNumber(total), label: t('catalogsHero.catalogObjects') },
    ...(closest ? [{ value: `${closest.label} ${closest.pct}%`, label: t('catalogsHero.closest') }] : []),
  ];

  return (
    <PageTitleRow
      title={t('catalogsHero.title')}
      isDark={isDark}
      showStats={loaded}
      stats={stats}
      actions={(
        <div className="flex flex-wrap items-center gap-2">
        {/* Books of objects live with the catalogs, next to the wall and its poster. */}
        <Link to="/catalogs/books" className={buttonClass('secondary', 'sm', isDark)}>
          <BookImage className="h-3.5 w-3.5" aria-hidden="true" />
          {t('books.title')}
        </Link>
        <div className={segmentGroup(isDark)} role="group" aria-label={t('catalogRow.view')}>
          {([['grid', LayoutGrid], ['list', List]] as const).map(([id, Icon]) => (
            <button key={id} type="button" className={segment(isDark, layout === id)} aria-pressed={layout === id} onClick={() => onLayoutChange(id)}>
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {t(`catalogRow.${id}`)}
            </button>
          ))}
        </div>
        </div>
      )}
    />
  );
}
