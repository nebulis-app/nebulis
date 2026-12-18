/**
 * Hub listing all available observing catalog progress boards: the Catalogs tab of Explore.
 * Route: /catalogs, rendered by ExplorePage.
 */
import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../hooks/useTheme';
import { getCatalogProgress } from '../lib/api/catalogs';
import { CATALOG_LIST } from '../lib/catalogMeta';
import { CatalogPanel } from '../components/catalogs/CatalogPanel';
import { CatalogRow } from '../components/catalogs/CatalogRow';
import { CatalogsHeader, type CatalogsLayout } from '../components/catalogs/CatalogsHeader';
import { TourAnchor } from '../components/tour/TourAnchor';
import { setUiSetting } from '../lib/uiSettings';

const LAYOUT_STORAGE_KEY = 'nebulis-catalogs-layout';

function readLayout(): CatalogsLayout {
  try { return localStorage.getItem(LAYOUT_STORAGE_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
}

export function CatalogsHub() {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();

  const [layout, setLayout] = useState<CatalogsLayout>(readLayout);
  const changeLayout = (next: CatalogsLayout) => {
    setLayout(next);
    try { setUiSetting(LAYOUT_STORAGE_KEY, next); } catch { /* storage unavailable */ }
  };

  const results = useQueries({
    queries: CATALOG_LIST.map(c => ({
      queryKey: ['catalog-progress', c.id],
      queryFn: () => getCatalogProgress(c.id),
      staleTime: 60_000,
    })),
  });

  const visible = CATALOG_LIST.map((meta, i) => ({ meta, query: results[i] }));

  // The programs are not disjoint: Caldwell and Herschel 400 share 45 objects,
  // and many Sharpless nebulas are also Messier/NGC targets, so summing their
  // totals would count those twice on both sides of the ratio. Dedupe on the
  // canonical NGC id the payload already carries (C2 and NGC40 are the same
  // object) and count each one once.
  const allLoaded = visible.length > 0 && visible.every(({ query }) => query.data);
  const uniqueObjects = new Map<string, boolean>();
  if (allLoaded) {
    for (const { query } of visible) {
      for (const o of query.data?.objects ?? []) {
        const key = o.ngcName ?? o.id;
        uniqueObjects.set(key, (uniqueObjects.get(key) ?? false) || o.isImaged);
      }
    }
  }
  const grandTotal = uniqueObjects.size;
  const grandImaged = [...uniqueObjects.values()].filter(Boolean).length;

  // The catalog nearest to done, for the header: the one number the grid does not show at a glance.
  let closest: { label: string; pct: number } | null = null;
  let closestTotal = 0;
  for (const { meta, query } of visible) {
    const done = query.data?.imagedCount ?? 0;
    if (done === 0 || meta.total === 0) continue;
    const share = Math.round((done / meta.total) * 100);
    if (!closest || share > closest.pct || (share === closest.pct && meta.total > closestTotal)) {
      closest = { label: t(meta.labelKey), pct: share };
      closestTotal = meta.total;
    }
  }

  return (
    <TourAnchor id="catalogs" className="block space-y-6">
      <CatalogsHeader
        isDark={isDark}
        imaged={grandImaged}
        total={grandTotal}
        loaded={allLoaded}
        closest={allLoaded ? closest : null}
        layout={layout}
        onLayoutChange={changeLayout}
      />

      {layout === 'list' ? (
        <ul className="space-y-2">
          {visible.map(({ meta, query }) => (
            <CatalogRow key={meta.id} meta={meta} progress={query.data} isLoading={query.isPending} isDark={isDark} />
          ))}
        </ul>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {visible.map(({ meta, query }) => (
            <CatalogPanel
              key={meta.id}
              meta={meta}
              progress={query.data}
              isLoading={query.isPending}
            />
          ))}
        </div>
      )}
    </TourAnchor>
  );
}
