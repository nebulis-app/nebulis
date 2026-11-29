/**
 * Compact catalog panel used on the Catalogs hub.
 *
 * Each panel is a poster for one observing program: a deep-sky hero image
 * behind a dark scrim, a short story, and live progress from the user's
 * library. The grid shows several programs at once, so the panel stays
 * deliberately short; the full type breakdown lives on the board itself.
 */
import { Link } from 'react-router-dom';
import { ArrowRight, Images } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CatalogMeta } from '../../lib/catalogMeta';
import { CatalogHeroImage } from './CatalogHeroImage';

interface Props {
  meta: CatalogMeta;
  progress: { imagedCount: number } | undefined;
  isLoading: boolean;
}

/** Poster-sized crop of the catalog's signature object. */
const HERO_WIDTH = 760;
const HERO_HEIGHT = 1140;

export function CatalogPanel({ meta, progress, isLoading }: Props) {
  const { t } = useTranslation('catalogs');
  const imaged = progress?.imagedCount ?? 0;
  const pct = meta.total > 0 ? Math.round((imaged / meta.total) * 100) : 0;
  const remaining = meta.total - imaged;
  const label = t(meta.labelKey);

  // A stretched link covers the card, so the "My catalog" pill can be a real
  // sibling link instead of an anchor nested inside an anchor.
  return (
    <div
      className="group relative flex flex-col overflow-hidden rounded-2xl bg-slate-950
        min-h-[18rem] sm:min-h-[19rem] lg:h-[21rem] lg:min-h-[19rem] lg:max-h-[23rem]
        transition-transform duration-200 ease-out hover:-translate-y-0.5"
    >
      <Link
        to={`/catalogs/${meta.id}`}
        aria-label={t('catalogPanel.ariaLabel', { label, imaged, total: meta.total })}
        className="absolute inset-0 z-10 rounded-2xl
          focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
      />
      {/* Hero imagery */}
      <div className="absolute inset-0 overflow-hidden">
        <CatalogHeroImage
          ids={meta.heroIds}
          width={HERO_WIDTH}
          height={HERO_HEIGHT}
          className="saturate-125 contrast-[1.08] brightness-[0.95]
            group-hover:scale-[1.03] group-hover:brightness-105"
        />
      </div>

      {/* Scrim: keeps every line of text readable over any sky field */}
      <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/80 to-slate-950/25" />
      <div className="absolute inset-0 bg-gradient-to-br from-slate-950/60 via-transparent to-transparent" />

      {/* Hairline border, a little brighter on hover */}
      <div
        className="absolute inset-0 rounded-2xl pointer-events-none"
        style={{ boxShadow: `inset 0 0 0 1px rgba(255,255,255,0.10)` }}
      />
      <div
        className="absolute inset-0 rounded-2xl opacity-0 transition-opacity duration-200 group-hover:opacity-100 pointer-events-none"
        style={{ boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.28)' }}
      />

      {/* Content */}
      <div className="pointer-events-none relative flex h-full flex-col p-4 sm:p-5">

        {/* Object count */}
        <div className="flex items-center justify-end">
          <span className="rounded-full bg-white/10 px-3 py-1 text-[0.6875rem] font-medium text-white/80 ring-1 ring-inset ring-white/15">
            {t('catalogPanel.objectsCount', { count: meta.total })}
          </span>
        </div>

        <div className="flex-1" />

        {/* Title block */}
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[0.6875rem] font-medium text-white/70">
              {meta.credit}
            </div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-white mt-1">
              {label}
            </h2>
          </div>
          <div className="shrink-0 text-right leading-none">
            <div
              className="font-display text-2xl font-bold tabular-nums text-white"
            >
              {isLoading ? '--' : pct}
              {/* On the baseline: raised, it read as a footnote mark. */}
              <span className="ml-0.5 text-base font-semibold text-white/60">%</span>
            </div>
          </div>
        </div>

        {/* Story. Two lines keeps every panel the same compact height. */}
        <p className="mt-2 min-h-[2.5rem] line-clamp-2 text-[0.75rem] sm:text-[0.8125rem] leading-relaxed text-white/70">
          {t(meta.blurbKey)}
        </p>

        {/* Progress bar */}
        <div className="mt-3">
          <div className="flex items-baseline justify-between text-[0.6875rem] mb-2">
            <span className="font-medium text-white/90 tabular-nums">
              {isLoading ? t('catalogPanel.loadingProgress') : t('catalogPanel.imagedOfTotal', { imaged, total: meta.total })}
            </span>
            <span className="text-white/50 tabular-nums">
              {isLoading ? '' : remaining === 0 ? t('catalogPanel.complete') : t('catalogPanel.toGo', { count: remaining })}
            </span>
          </div>
          <div className={`h-2 rounded-full bg-white/10 overflow-hidden ${isLoading ? 'animate-pulse' : ''}`}>
            <div
              className="h-full rounded-full bg-accent-400 transition-all duration-700 ease-out"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* Call to action. The whole card is the link to the board, so "Open board" is a quiet cue, not one of seven
            amber buttons on the page; amber is kept for progress. */}
        <div className="mt-3 flex min-h-8 items-center gap-2">
          <div className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-white/[0.07] px-3 text-xs font-semibold text-white ring-1 ring-inset ring-white/15 transition-colors group-hover:bg-white/15">
            {t('catalogPanel.openBoard')}
            <ArrowRight className="h-3.5 w-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
          </div>

          {imaged > 0 ? (
            <Link
              to={`/catalogs/${meta.id}/mine`}
              aria-label={t('catalogPanel.myCatalogAria', { label, count: imaged })}
              className="pointer-events-auto relative z-20 ml-auto inline-flex h-8 min-w-0 items-center gap-1.5 rounded-xl bg-white/10 px-3 text-xs font-medium text-white
                ring-1 ring-inset ring-white/20 transition-colors duration-200 hover:bg-white/20
                focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              <Images className="h-3.5 w-3.5 shrink-0 text-accent-400" aria-hidden="true" />
              <span className="truncate">{t('catalogPanel.myCatalogShort')}</span>
            </Link>
          ) : !isLoading && (
            // Same slot on every card, so a catalog with nothing imaged yet does not look broken.
            <span className="ml-auto text-[0.6875rem] text-white/45">{t('catalogPanel.nothingImaged')}</span>
          )}
        </div>
      </div>
    </div>
  );
}
