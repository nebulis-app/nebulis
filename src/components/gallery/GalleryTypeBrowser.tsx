import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Images } from 'lucide-react';
import { getLibraryFileThumbnailUrl } from '../../lib/api/library';
import { classOfType, type ObjectClass } from '../../lib/objectCategories';
import { ALL_FILTER_ID } from '../../lib/objectTypeFilters';
import { formatNumber } from '../../lib/formatLocale';
import { pictureVersion } from './galleryUtils';
import type { GalleryTypeGroup } from './typeBrowser';

const TYPE_DOT: Record<ObjectClass, { dark: string; light: string }> = {
  galaxy: { dark: 'bg-violet-400', light: 'bg-violet-600' },
  nebula: { dark: 'bg-cyan-400', light: 'bg-cyan-600' },
  cluster: { dark: 'bg-amber-400', light: 'bg-amber-600' },
};

function coverUrl(group: GalleryTypeGroup): string {
  // 800 px because a type tile can be twice as wide as a grid card; keep the thumbnail's own version stamp so an
  // edited picture does not leave a stale cover.
  const version = pictureVersion(group.cover.thumbUrl);
  const base = getLibraryFileThumbnailUrl(group.cover.path, 800, 800);
  return version ? `${base}&v=${encodeURIComponent(version)}` : base;
}

function TypeTile({ group, isDark }: { group: GalleryTypeGroup; isDark: boolean }) {
  const { t } = useTranslation('library');
  const objectClass = classOfType(group.label);
  const dot = objectClass ? TYPE_DOT[objectClass][isDark ? 'dark' : 'light'] : isDark ? 'bg-slate-500' : 'bg-slate-400';
  return (
    <Link
      to={`/library/gallery?type=${encodeURIComponent(group.id)}`}
      className="group relative block aspect-square overflow-hidden rounded-2xl bg-slate-950 outline-none transition-transform duration-200 hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-accent-500/40 focus-visible:ring-offset-2"
    >
      <img
        src={coverUrl(group)}
        alt=""
        decoding="async"
        className="absolute inset-0 h-full w-full object-cover saturate-110 transition-transform duration-500 group-hover:scale-105"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/45 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
          <h3 className="font-display text-xl font-bold leading-tight text-white drop-shadow sm:text-2xl">{group.label}</h3>
        </div>
        <p className="mt-1 text-xs font-medium text-white/75">{t('galleryPage.pictureCount', { count: group.count })}</p>
      </div>
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ${
          isDark ? 'ring-slate-800 group-hover:ring-white/30' : 'ring-slate-200 group-hover:ring-slate-300'
        }`}
      />
    </Link>
  );
}

interface Props {
  groups: GalleryTypeGroup[];
  total: number;
  isDark: boolean;
}

/** The Gallery's first screen: one tile per object type, then the way into every picture in one grid. */
export function GalleryTypeBrowser({ groups, total, isDark }: Props) {
  const { t } = useTranslation('library');
  return (
    <section aria-labelledby="gallery-browse-types" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="gallery-browse-types" className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
          {t('galleryPage.browseByType')}
        </h2>
        <Link
          to={`/library/gallery?type=${ALL_FILTER_ID}`}
          className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium ring-1 ring-inset transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 sm:px-4 ${
            isDark
              ? 'bg-slate-900/70 text-slate-200 ring-slate-700/60 hover:bg-slate-800'
              : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-100'
          }`}
        >
          <Images className="h-4 w-4" aria-hidden="true" />
          {t('galleryPage.allImages')}
          <span className={`text-xs tabular-nums ${isDark ? 'text-slate-400' : 'text-slate-500'}`} aria-hidden="true">
            {formatNumber(total)}
          </span>
        </Link>
      </div>
      {groups.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-5">
          {groups.map(group => (
            <TypeTile key={group.id} group={group} isDark={isDark} />
          ))}
        </div>
      )}
    </section>
  );
}
