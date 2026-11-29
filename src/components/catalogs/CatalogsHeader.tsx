/**
 * Page header for the Catalogs hub: the title, how far along the whole set of
 * programs is, and the catalog filter, on one plain row with no banner.
 *
 * The counts stay still while the filter narrows the grid — they describe the
 * programs currently switched on, which the filter button itself names. The
 * per-program progress lives on the panels below.
 */
import { useTranslation } from 'react-i18next';
import { formatNumber } from '../../lib/formatLocale';
import { PageTitleRow } from '../ui/PageTitleRow';
import { CatalogFilterMenu } from './CatalogFilterMenu';
import type { CatalogMeta } from '../../lib/catalogMeta';

interface Props {
  isDark: boolean;
  /** Unique objects imaged across every selected program (payload deduped on
   *  the shared NGC id, so a target in two catalogs counts once). */
  imaged: number;
  /** Unique objects across every selected program. */
  total: number;
  /** False until every program's progress query has resolved. */
  loaded: boolean;
  /** Checkbox fill for the filter; the theme's bright accent. */
  accent: string;
  /** Every catalog the filter can switch on or off. */
  catalogs: CatalogMeta[];
  /** Catalogs currently hidden by the user. */
  hidden: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onShowAll: () => void;
  /** The visible catalog with the highest share imaged (ties go to the larger one), or null before anything is imaged. */
  closest?: { label: string; pct: number } | null;
}

export function CatalogsHeader({
  isDark, imaged, total, loaded, accent, catalogs, hidden, onToggle, onShowAll, closest = null,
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
        <CatalogFilterMenu
          isDark={isDark}
          catalogs={catalogs}
          hidden={hidden}
          onToggle={onToggle}
          onShowAll={onShowAll}
          accent={accent}
        />
      )}
    />
  );
}
