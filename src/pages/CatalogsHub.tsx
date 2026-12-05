/**
 * Hub listing all available observing catalog progress boards.
 * Route: /catalogs
 */
import { useEffect, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../hooks/useTheme';
import { getCatalogProgress } from '../lib/api/catalogs';
import { CATALOG_LIST } from '../lib/catalogMeta';
import { CatalogPanel } from '../components/catalogs/CatalogPanel';
import { CatalogsHeader } from '../components/catalogs/CatalogsHeader';
import { TourAnchor } from '../components/tour/TourAnchor';
import { setUiSetting } from '../lib/uiSettings';

const HIDDEN_STORAGE_KEY = 'catalogs.hidden';

/** Catalogs the user has switched off in the hero filter. Kept in
 *  localStorage so the choice survives a reload. */
function readHidden(): Set<string> {
  try {
    const raw = localStorage.getItem(HIDDEN_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function CatalogsHub() {
  const { t } = useTranslation('catalogs');
  const { isNight, isSpace, isDark } = useTheme();
  // Panels sit on dark sky imagery in every theme. The header is theme-driven,
  // so its filter checks take the burnt amber on a pale background and the
  // bright accent on a dark one.
  const accent = isNight ? '#f87171' : isSpace ? '#a78bfa' : isDark ? '#fbbf24' : '#b45309';

  const [hidden, setHidden] = useState<Set<string>>(readHidden);
  useEffect(() => {
    try { setUiSetting(HIDDEN_STORAGE_KEY, JSON.stringify([...hidden])); } catch { /* storage unavailable */ }
  }, [hidden]);
  const toggleCatalog = (id: string) => {
    setHidden(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const showAll = () => setHidden(new Set());

  const results = useQueries({
    queries: CATALOG_LIST.map(c => ({
      queryKey: ['catalog-progress', c.id],
      queryFn: () => getCatalogProgress(c.id),
      staleTime: 60_000,
    })),
  });

  const visible = CATALOG_LIST
    .map((meta, i) => ({ meta, query: results[i] }))
    .filter(({ meta }) => !hidden.has(meta.id));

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
        accent={accent}
        catalogs={CATALOG_LIST}
        hidden={hidden}
        onToggle={toggleCatalog}
        onShowAll={showAll}
        closest={allLoaded ? closest : null}
      />

      {visible.length === 0 ? (
        <div className="rounded-3xl bg-slate-950 p-8 text-center ring-1 ring-inset ring-white/10">
          <p className="text-sm text-white/70">{t('catalogsHero.filterEmpty')}</p>
          <button
            type="button"
            onClick={showAll}
            className="mt-4 rounded-lg bg-white/10 px-4 py-2 text-sm font-semibold text-white ring-1 ring-inset ring-white/15 transition hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            {t('catalogsHero.filterShowAll')}
          </button>
        </div>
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
