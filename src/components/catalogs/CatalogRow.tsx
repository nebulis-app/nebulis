/**
 * One observing program as a row, for the Catalogs hub's list view: the poster's picture as a small
 * thumbnail, the name and credit, the figures people compare programs by, and a progress bar.
 *
 * The whole row opens the board (a stretched link); "My catalog" is a sibling link above it, so no
 * anchor sits inside another. Uses theme tokens, unlike the poster, because a row has no picture
 * behind its text.
 */
import { Link } from 'react-router-dom';
import { ArrowRight, Images } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '../../lib/formatLocale';
import type { CatalogMeta } from '../../lib/catalogMeta';
import { CatalogHeroImage } from './CatalogHeroImage';

interface Props {
  meta: CatalogMeta;
  progress: { imagedCount: number; objects: { sessionCount: number }[] } | undefined;
  isLoading: boolean;
  isDark: boolean;
}

function Stat({ label, value, isDark, dim = false }: { label: string; value: string; isDark: boolean; dim?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-slate-500">{label}</div>
      <div className={`font-display text-sm font-semibold tabular-nums ${dim ? 'text-slate-500' : isDark ? 'text-slate-100' : 'text-slate-900'}`}>{value}</div>
    </div>
  );
}

export function CatalogRow({ meta, progress, isLoading, isDark }: Props) {
  const { t } = useTranslation('catalogs');
  const imaged = progress?.imagedCount ?? 0;
  const pct = meta.total > 0 ? Math.round((imaged / meta.total) * 100) : 0;
  const remaining = meta.total - imaged;
  const sessions = progress ? progress.objects.reduce((sum, o) => sum + o.sessionCount, 0) : 0;
  const label = t(meta.labelKey);
  const dash = '--';

  return (
    <li
      className={`group relative flex flex-col gap-3 rounded-2xl border p-3 transition-colors sm:flex-row sm:items-center sm:gap-4 ${
        isDark ? 'border-slate-800 bg-slate-900 hover:border-slate-700 hover:bg-slate-800/60' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
      }`}
    >
      <Link
        to={`/catalogs/${meta.id}`}
        aria-label={t('catalogPanel.ariaLabel', { label, imaged, total: meta.total })}
        className="absolute inset-0 z-10 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
      />

      <div className="flex min-w-0 items-center gap-3 sm:w-[16rem] sm:shrink-0 lg:w-auto lg:flex-1">
        <div className="relative h-14 w-20 shrink-0 overflow-hidden rounded-xl bg-slate-950 ring-1 ring-inset ring-white/10">
          <CatalogHeroImage ids={meta.heroIds} width={240} height={168} className="saturate-125" />
        </div>
        <div className="min-w-0">
          <div className={`truncate text-[0.6875rem] font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{meta.credit}</div>
          <h2 className={`font-display truncate text-base font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{label}</h2>
          <p className={`hidden truncate text-xs lg:block ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{t(meta.taglineKey)}</p>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-3 sm:flex sm:flex-1 sm:items-center sm:justify-end sm:gap-6 lg:flex-none">
        <Stat isDark={isDark} label={t('catalogRow.objects')} value={formatNumber(meta.total)} />
        <Stat isDark={isDark} label={t('catalogRow.imaged')} value={isLoading ? dash : formatNumber(imaged)} dim={!isLoading && imaged === 0} />
        <Stat isDark={isDark} label={t('catalogRow.toGo')} value={isLoading ? dash : formatNumber(remaining)} />
        <Stat isDark={isDark} label={t('catalogRow.sessions')} value={isLoading ? dash : formatNumber(sessions)} dim={!isLoading && sessions === 0} />
      </div>

      <div className="flex items-center gap-3 sm:w-44 sm:shrink-0 lg:w-56">
        <div className={`h-2 min-w-0 flex-1 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'} ${isLoading ? 'animate-pulse' : ''}`}>
          <div className="h-full rounded-full bg-accent-400 transition-all duration-700 ease-out" style={{ width: `${pct}%` }} />
        </div>
        <span className={`w-10 shrink-0 text-right font-display text-sm font-semibold tabular-nums ${!isLoading && imaged === 0 ? 'text-slate-500' : isDark ? 'text-slate-100' : 'text-slate-900'}`}>
          {isLoading ? dash : remaining === 0 ? t('catalogPanel.complete') : `${pct}%`}
        </span>
      </div>

      <div className="flex items-center gap-2 sm:w-[11.5rem] sm:shrink-0">
        {imaged > 0 ? (
          <Link
            to={`/catalogs/${meta.id}/mine`}
            aria-label={t('catalogPanel.myCatalogAria', { label, count: imaged })}
            className={`relative z-20 inline-flex h-8 min-w-0 items-center gap-1.5 rounded-xl px-3 text-xs font-medium ring-1 ring-inset transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
              isDark ? 'bg-slate-800/70 text-slate-200 ring-slate-700 hover:bg-slate-800' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-100'
            }`}
          >
            <Images className="h-3.5 w-3.5 shrink-0 text-accent-400" aria-hidden="true" />
            <span className="truncate">{t('catalogPanel.myCatalogShort')}</span>
          </Link>
        ) : !isLoading && (
          <span className="text-[0.6875rem] text-slate-500">{t('catalogPanel.nothingImaged')}</span>
        )}
        <ArrowRight className={`ml-auto h-4 w-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} aria-hidden="true" />
      </div>
    </li>
  );
}
