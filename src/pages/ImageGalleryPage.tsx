import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { isImageFavoriteVars, type ImageFavoriteVars } from '../lib/favoriteMutations';
import { useAuth } from '../contexts/AuthContext';
import {
  Star, Images, Search, Filter, Sparkles, X, LayoutGrid, LayoutDashboard, SlidersHorizontal, SquareCheck, Plus,
} from 'lucide-react';
import {
  getAllLibraryImages, getLibraryObjects, toggleImageFavorite, getLibraryObjectFilters, type LibraryImage,
} from '../lib/api/library';
import { getSettings } from '../lib/api/settings';
import { normalizeSearch } from '../lib/dsoSearch';
import { useTheme } from '../hooks/useTheme';
import { SlideshowMode } from '../components/gallery/SlideshowMode';
import { GalleryHeader } from '../components/gallery/GalleryHeader';
import { summarizeGallery } from '../components/gallery/galleryUtils';
import { baseIdLookup } from '../lib/variantFamily';
import { LoadFailure } from '../components/library/LoadFailure';
import { ImageViewer } from '../components/gallery/ImageViewer';
import { ObjectImageEditor } from '../components/objectDetail/ObjectImageEditor';
import type { ObjectEditRequest } from '../components/objectDetail/objectEditRequest';
import { ImageCard } from '../components/gallery/ImageCard';
import { GalleryTypeBrowser } from '../components/gallery/GalleryTypeBrowser';
import { buildGalleryTypeGroups } from '../components/gallery/typeBrowser';
import { MosaicWall, type MosaicTile } from '../components/mosaic/MosaicWall';
import { useClickOutside } from '../hooks/useClickOutside';
import { useProgressiveList } from '../hooks/useProgressiveList';
import { FilterSection, Pill, TypeFilterSection, PopoverResetButton } from '../components/filters/toolbarParts';
import { TOOLBAR_BTN, POPOVER, popoverSurface } from '../components/filters/toolbarStyles';
import { TourAnchor } from '../components/tour/TourAnchor';
import { buildTypeFilters, countGroupChips, matchesFilter, filterLabel, ALL_FILTER_ID } from '../lib/objectTypeFilters';
import { isOptionValue } from '../lib/typeGuards';
import { formatNumber } from '../lib/formatLocale';
import { invalidatePictureQueries } from '../lib/pictureQueries';
import { FILTER_ON, toolbarIdle } from '../components/filters/selection';
import { setUiSetting } from '../lib/uiSettings';
import { buttonClass } from '../components/ui/buttonClass';
import { openAddToAlbum } from '../components/share/albumPictures';

type SortKey = 'name-asc' | 'name-desc' | 'date-desc' | 'date-asc';

const SORT_OPTIONS: { value: SortKey; labelKey: string }[] = [
  { value: 'name-asc',  labelKey: 'galleryPage.sortNameAsc' },
  { value: 'name-desc', labelKey: 'galleryPage.sortNameDesc' },
  { value: 'date-desc', labelKey: 'galleryPage.sortDateDesc' },
  { value: 'date-asc',  labelKey: 'galleryPage.sortDateAsc' },
];

const SORT_STORAGE_KEY = 'nebulis-gallery-sort';
const DEFAULT_SORT: SortKey = 'name-asc';
const LAYOUT_STORAGE_KEY = 'nebulis-gallery-layout';
const MOSAIC_LABELS_STORAGE_KEY = 'nebulis-mosaic-labels';
/** Cards mounted per step of the grid: 2, 3, 4, 5 and 6 columns all divide it, so a step ends on a full row. */
const GRID_RENDER_STEP = 120;
/** The wall shows this many pictures at most, favorites and processed ones first. */
const MOSAIC_LIMIT = 600;

type LayoutMode = 'grid' | 'mosaic';

function readStoredLayout(): LayoutMode {
  try { return localStorage.getItem(LAYOUT_STORAGE_KEY) === 'mosaic' ? 'mosaic' : 'grid'; } catch { return 'grid'; }
}

function readStoredSort(): SortKey {
  try {
    const v = localStorage.getItem(SORT_STORAGE_KEY);
    if (v !== null && isOptionValue(SORT_OPTIONS, v)) return v;
  } catch { /* ignore */ }
  return DEFAULT_SORT;
}

export function ImageGalleryPage() {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();

  // The type (or "all") is in the address: no type means the type browser, which is where the page drops
  // a visitor; a type means its grid, so Back returns to the browser and a type grid can be bookmarked.
  const [searchParams, setSearchParams] = useSearchParams();
  const typeParam = searchParams.get('type');
  const browsingTypes = typeParam === null;
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>(readStoredSort);
  const [viewOpen, setViewOpen] = useState(false);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(readStoredLayout);
  const viewRef = useRef<HTMLDivElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef<HTMLDivElement>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [editRequest, setEditRequest] = useState<ObjectEditRequest | null>(null);
  const [slideshowImages, setSlideshowImages] = useState<LibraryImage[] | null>(null);
  // The album ids picked so far, or null when the grid is not picking.
  const [picked, setPicked] = useState<string[] | null>(null);

  const { data: serverImages, isLoading, isFetching: isImagesFetching, error, refetch: refetchImages } = useQuery({
    queryKey: ['all-library-images'],
    queryFn: getAllLibraryImages,
    staleTime: 5 * 60 * 1000,
  });

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: getSettings,
  });

  // Independent of activeFilterId: "kind" (processed vs raw) is orthogonal to
  // object type and to Favorites, so it layers on top of whichever of those is
  // selected rather than replacing it — a user can ask for processed Galaxies,
  // or processed Favorites, not just one or the other.
  //
  // Starts from the settings default once that query resolves; a click on the
  // toggle overrides it for the rest of the visit. Derived rather than seeded
  // via a setState-in-effect once settings arrives — same reasoning as
  // effectiveFilterId below.
  const [processedOnlyOverride, setProcessedOnlyOverride] = useState<boolean | null>(null);
  const processedOnly = processedOnlyOverride ?? settings?.galleryProcessedOnlyDefault ?? false;
  // Favorites and Processed are two ways into the same list, not two filters that narrow each other: with both on the
  // Gallery shows an image that is either one, and with neither on it shows every image. Same default-then-override
  // handling as Processed.
  const [favoritesOverride, setFavoritesOverride] = useState<boolean | null>(null);
  const favoritesOnly = favoritesOverride ?? settings?.galleryFavoritesDefault ?? false;

  const { data: objectFilters = [] } = useQuery({
    queryKey: ['library-object-filters'],
    queryFn: getLibraryObjectFilters,
  });

  // Granular filters for every distinct object type across the images, with
  // counts. Excludes any type whose label already matches a curated group
  // (e.g. exact "Galaxy" vs the "Galaxy" group) to avoid two identically
  // labeled chips.
  const typeFilters = useMemo(
    () => buildTypeFilters((serverImages ?? []).map(i => i.objectType), objectFilters),
    [serverImages, objectFilters],
  );
  // Curated groups that actually cover some image, with counts, so the Filters
  // popover never offers a type that would show an empty grid.
  const chips = useMemo(
    () => countGroupChips(objectFilters, (serverImages ?? []).map(i => i.objectType)),
    [serverImages, objectFilters],
  );

  // If the address names a type that is gone from the library (or is not a visible chip), fall back to All
  // during render, rather than through a corrective state update.
  const effectiveFilterId =
    typeParam !== null &&
    (typeParam === ALL_FILTER_ID ||
      chips.some(c => c.id === typeParam) ||
      typeFilters.some(tf => tf.id === typeParam))
      ? typeParam
      : ALL_FILTER_ID;

  function selectType(id: string | null, opts?: { replace?: boolean }) {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (id === null) next.delete('type');
      else next.set('type', id);
      return next;
    }, { replace: opts?.replace });
  }

  useClickOutside(filtersRef, () => setFiltersOpen(false), { enabled: filtersOpen, closeOnEscape: true });

  const favMutation = useMutation({
    mutationKey: ['toggle-image-favorite'],
    mutationFn: ({ imagePath, isFavorite }: { imagePath: string; isFavorite: boolean }) =>
      toggleImageFavorite(imagePath, isFavorite),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['all-library-images'] });
      queryClient.invalidateQueries({ queryKey: ['image-favorites'] });
    },
  });

  // Unifying Lens: derive the displayed favorite state by overlaying any
  // in-flight favorite mutations on top of the server cache. No setQueryData,
  // no rollback — when the mutation settles, the overlay disappears naturally.
  const pendingFavorites = useMutationState<ImageFavoriteVars | null>({
    filters: { mutationKey: ['toggle-image-favorite'], status: 'pending' },
    select: m => (isImageFavoriteVars(m.state.variables) ? m.state.variables : null),
  });
  const images = useMemo(() => {
    if (!serverImages) return serverImages;
    if (pendingFavorites.length === 0) return serverImages;
    const overlay = new Map<string, boolean>();
    for (const p of pendingFavorites) if (p) overlay.set(p.imagePath, p.isFavorite);
    return serverImages.map(img => {
      const pending = overlay.get(img.path);
      return pending === undefined ? img : { ...img, isFavorite: pending };
    });
  }, [serverImages, pendingFavorites]);

  // The type browser's tiles, with counts and a cover picture, from the same groups and matcher as the filter.
  const typeGroups = useMemo(
    () => buildGalleryTypeGroups(images ?? [], objectFilters),
    [images, objectFilters],
  );

  // Filter/sort against a deferred copy of the search string so typing stays at
  // 60fps while a 1k-10k image grid reconciles behind it.
  const deferredSearch = useDeferredValue(search);
  const filtered = useMemo(() => {
    if (!images) return [];
    const q = normalizeSearch(deferredSearch);
    const list = images.filter(img => {
      if (!matchesFilter(effectiveFilterId, { objectType: img.objectType, isFavorite: img.isFavorite }, objectFilters)) {
        return false;
      }
      if ((processedOnly || favoritesOnly) && !((processedOnly && img.isProcessed) || (favoritesOnly && img.isFavorite))) return false;
      if (q) {
        // Match the catalog designation (objectId, e.g. "M33", "NGC598") as
        // well as the common name and filename, all normalized so "M33",
        // "M 33" and "NGC0598" resolve the same way.
        const fields = [img.objectName, img.name, img.objectId];
        if (!fields.some(f => normalizeSearch(f).includes(q))) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortKey) {
        case 'name-asc':
          return (a.objectName ?? '').localeCompare(b.objectName ?? '') || (a.name ?? '').localeCompare(b.name ?? '');
        case 'name-desc':
          return (b.objectName ?? '').localeCompare(a.objectName ?? '') || (b.name ?? '').localeCompare(a.name ?? '');
        case 'date-desc':
          return (b.date ?? '').localeCompare(a.date ?? '');
        case 'date-asc':
          return (a.date ?? '').localeCompare(b.date ?? '');
        default: {
          // Every SORT_OPTIONS entry must define an order here. Unreachable at
          // runtime (readStoredSort narrows), so it keeps the neutral compare.
          const _exhaustive: never = sortKey;
          void _exhaustive;
          return 0;
        }
      }
    });
  }, [images, effectiveFilterId, objectFilters, processedOnly, favoritesOnly, deferredSearch, sortKey]);

  // The grid mounts a few screens of cards and adds more as the page scrolls. The viewer still gets the whole
  // filtered list, so stepping through pictures is not limited to what has been scrolled to.
  const { visible: gridImages, hasMore: gridHasMore, setSentinel: setGridSentinel } = useProgressiveList(filtered, GRID_RENDER_STEP);

  // Depend on favMutation.mutate, not favMutation itself: useMutation returns a
  // fresh object every render (`{ ...result, mutate, mutateAsync }`), so
  // `[favMutation]` makes this callback unstable every render and defeats
  // ImageCard's memo on an unpaginated grid that can hold thousands of images.
  // `mutate` is a useCallback keyed on the observer, so it IS stable.
  const favMutate = favMutation.mutate;
  const handleToggleFavorite = useCallback((img: LibraryImage) => {
    favMutate({ imagePath: img.path, isFavorite: !img.isFavorite });
  }, [favMutate]);

  const picking = picked !== null;
  const handlePickImage = useCallback((img: LibraryImage) => {
    const id = img.albumImageId;
    if (!id) return;
    setPicked(current => (current?.includes(id) ? current.filter(value => value !== id) : [...(current ?? []), id]));
  }, []);

  const handleOpenImage = useCallback((img: LibraryImage) => {
    const idx = filtered.findIndex(f => f.path === img.path);
    if (idx >= 0) setViewerIndex(idx);
  }, [filtered]);

  // Capture a stable snapshot at launch time so the slideshow never re-pools
  // from parent re-renders caused by optimistic updates. At the root it plays
  // every picture; inside a type it plays that type's pictures.
  function launchSlideshow() {
    if (!images || images.length === 0) return;
    const scope = browsingTypes || effectiveFilterId === ALL_FILTER_ID
      ? images
      : images.filter(img => matchesFilter(effectiveFilterId, { objectType: img.objectType, isFavorite: img.isFavorite }, objectFilters));
    if (scope.length === 0) return;
    setSlideshowImages([...scope]);
  }

  useClickOutside(viewRef, () => setViewOpen(false), { enabled: viewOpen, closeOnEscape: true });

  // Totals for the header and the two quick-filter chips: the whole gallery, not the filtered grid.
  // Folds mosaics into their object, so "objects" is the number the Library shows.
  const { data: libraryObjects } = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 5 * 60 * 1000 });
  const baseId = useMemo(() => baseIdLookup(libraryObjects), [libraryObjects]);
  const summary = useMemo(() => summarizeGallery(images ?? [], baseId), [images, baseId]);

  // Processed and Favorites have their own chips in the toolbar, so the Filters button only counts the type.
  const typeActive = effectiveFilterId !== ALL_FILTER_ID;
  const typeLabel = typeActive ? filterLabel(effectiveFilterId, objectFilters, typeFilters) : null;
  const anyFilterActive = typeActive || processedOnly || favoritesOnly || deferredSearch.trim() !== '';
  // "No favorites yet" and "no processed images yet" are only true when the chosen kinds do not exist at all; a match
  // hidden by the type or search is a plain miss.
  const chosenKindIsEmpty = (processedOnly || favoritesOnly)
    && (!processedOnly || summary.processed === 0)
    && (!favoritesOnly || summary.favorites === 0);
  const emptyKind = !chosenKindIsEmpty ? null : processedOnly ? 'processed' : 'favorites';
  function clearAllActive() {
    selectType(ALL_FILTER_ID, { replace: true });
    setProcessedOnlyOverride(false);
    setFavoritesOverride(false);
    setSearch('');
  }
  const gridTitle = typeActive && typeLabel ? typeLabel : t('galleryPage.allImages');

  function applyLayout(mode: LayoutMode) {
    setLayoutMode(mode);
    try { setUiSetting(LAYOUT_STORAGE_KEY, mode); } catch { /* ignore */ }
  }

  // Mosaic: favorites and processed pictures first, then newest; a tile's size follows that order. The sort menu
  // does not apply here, since position on the wall is not a list order.
  // Picking needs the grid, so the wall steps aside while it lasts.
  const mosaicOn = layoutMode === 'mosaic' && !picking;
  const mosaicImages = useMemo(() => {
    if (!mosaicOn) return [];
    const rank = (i: LibraryImage) => (i.isFavorite ? 2 : 0) + (i.isProcessed ? 1 : 0);
    return filtered
      .map((img, idx) => ({ img, idx }))
      .sort((a, b) => rank(b.img) - rank(a.img) || (b.img.date ?? '').localeCompare(a.img.date ?? '') || a.idx - b.idx)
      .slice(0, MOSAIC_LIMIT)
      .map(e => e.img);
  }, [mosaicOn, filtered]);
  const mosaicTiles = useMemo<MosaicTile[]>(() => mosaicImages.map((img, i) => ({
    id: img.path,
    title: img.objectName || img.objectId,
    subtitle: img.date || undefined,
    score: mosaicImages.length - i,
    href: img.downloadUrl,
    // The server's own tiers: thumbUrl is safe for any file type, previewUrl is the 2048 px one for a close look.
    imageUrl: (px: number) => (px > 500 ? img.previewUrl : img.thumbUrl),
  })), [mosaicImages]);
  const openMosaicTile = useCallback((path: string) => {
    const img = filtered.find(f => f.path === path);
    if (img) handleOpenImage(img);
  }, [filtered, handleOpenImage]);

  function applySort(key: SortKey) {
    setSortKey(key);
    try { setUiSetting(SORT_STORAGE_KEY, key); } catch { /* ignore */ }
  }

  if (slideshowImages) {
    return (
      <SlideshowMode
        initialImages={slideshowImages}
        favoritesOnly={false}
        processedOnly={settings?.planetariumProcessedOnlyDefault ?? false}
        showInfo={settings?.planetariumShowInfo ?? true}
        rotateCCW={settings?.slideshowRotateCCW ?? false}
        slideshowStyle={settings?.slideshowStyle ?? 'kenBurns'}
        onExit={() => setSlideshowImages(null)}
        onToggleFavorite={img =>
          favMutation.mutate({ imagePath: img.path, isFavorite: img.isFavorite })
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <TourAnchor id="gallery" className="block space-y-6">
      <GalleryHeader
        summary={summary}
        isDark={isDark}
        onLaunchSlideshow={launchSlideshow}
        canLaunchSlideshow={!!images && images.length > 0}
        pending={isLoading || !!error}
        title={browsingTypes ? undefined : gridTitle}
        back={browsingTypes ? undefined : { to: '/library/gallery', label: t('galleryPage.backToTypes') }}
      />

      {browsingTypes ? (
        isLoading ? (
          <div className="space-y-3">
            <p role="status" className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('galleryPage.loadingImages')}</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-5">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className={`aspect-square overflow-hidden rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
                  <div className="h-full w-full img-placeholder" />
                </div>
              ))}
            </div>
          </div>
        ) : error ? (
          <LoadFailure
            isDark={isDark}
            isFetching={isImagesFetching}
            message={error instanceof Error ? error.message : t('galleryPage.loadErrorFallback')}
            onRetry={() => void refetchImages()}
            showLog={isAdmin}
          />
        ) : images && images.length > 0 ? (
          <GalleryTypeBrowser groups={typeGroups} total={images.length} isDark={isDark} />
        ) : (
          <div className={`text-center py-20 space-y-6 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            <div className={`inline-flex p-6 rounded-full ${isDark ? 'bg-slate-900' : 'bg-slate-100'}`}>
              <Images className="w-12 h-12 opacity-40" />
            </div>
            <div className="space-y-2">
              <p className={`text-xl font-semibold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                {t('galleryPage.noImagesInLibrary')}
              </p>
              <p className="text-sm max-w-sm mx-auto">{t('galleryPage.importFromTelescopeHint')}</p>
            </div>
          </div>
        )
      ) : (
      <>
      <div className="flex flex-col sm:flex-row gap-3">
        <div className={`relative flex-1 ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
          <Search className={`absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
          <input
            type="text"
            placeholder={t('galleryPage.searchPlaceholder')} aria-label={t('galleryPage.searchPlaceholder')}
            value={search}
            onChange={e => setSearch(e.target.value)}
            className={`w-full pl-10 pr-4 py-2.5 rounded-xl text-sm ring-1 ring-inset transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/50 ${
              isDark ? 'bg-slate-900/70 ring-slate-700/60 placeholder-slate-400'
                     : 'bg-white ring-slate-200 placeholder-slate-500'
            }`}
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Processed and Favorites are a different axis (which images) than object type, so they stack with the
              type choice. Between themselves they add up: both on shows an image that is either. The label hides
              below lg so the row fits beside the search; the aria-label keeps the name. */}
          {([
            { key: 'processed', on: processedOnly, toggle: () => setProcessedOnlyOverride(!processedOnly), icon: Sparkles, label: t('galleryPage.showProcessed'), count: summary.processed },
            { key: 'favorites', on: favoritesOnly, toggle: () => setFavoritesOverride(!favoritesOnly), icon: Star, label: t('galleryPage.favorites'), count: summary.favorites },
          ]).map(chip => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.toggle}
              aria-pressed={chip.on}
              aria-label={chip.label}
              className={`${TOOLBAR_BTN} h-10 ${
                chip.on
                  ? FILTER_ON
                  : toolbarIdle(isDark)
              }`}
            >
              <chip.icon className={`w-4 h-4 ${chip.on && chip.key === 'favorites' ? 'fill-current' : ''}`} aria-hidden="true" />
              <span className="hidden lg:inline">{chip.label}</span>
              {!isLoading && !error && chip.count > 0 && <span className="toolbar-count text-xs tabular-nums opacity-60" aria-hidden="true">{formatNumber(chip.count)}</span>}
            </button>
          ))}

          <div ref={filtersRef} className="relative">
            <button
              type="button"
              onClick={() => setFiltersOpen(o => !o)}
              aria-haspopup="dialog"
              aria-expanded={filtersOpen}
              aria-label={t('galleryPage.filters')}
              className={`${TOOLBAR_BTN} ${
                typeActive
                  ? FILTER_ON
                  : toolbarIdle(isDark)
              }`}
            >
              <Filter className="w-4 h-4" />
              {/* Word and count hidden on a phone, as on the Library, so the toolbar stays on one row. */}
              <span className="hidden sm:inline">{t('galleryPage.filters')}</span>
              {typeActive && (
                <span className={`hidden sm:inline min-w-[1.25rem] px-1 rounded-full text-xs text-center bg-accent-500/25`}>
                  1
                </span>
              )}
            </button>
            {filtersOpen && (
              <div className={`${POPOVER} w-[22rem] max-w-[calc(100vw-2rem)] max-h-[75vh] overflow-y-auto p-4 space-y-4 ${popoverSurface(isDark)}`}>
                <PopoverResetButton isDark={isDark} label={t('galleryPage.reset')} disabled={!typeActive} onReset={() => selectType(ALL_FILTER_ID, { replace: true })} />
                <TypeFilterSection
                  isDark={isDark}
                  activeId={effectiveFilterId}
                  allId={ALL_FILTER_ID}
                  groups={chips}
                  types={typeFilters}
                  onSelect={id => selectType(id, { replace: true })}
                  labels={{
                    title: t('galleryPage.filterType'),
                    all: t('galleryPage.all'),
                    more: count => t('galleryPage.moreTypes', { count }),
                    fewer: t('galleryPage.fewerTypes'),
                  }}
                />
              </div>
            )}
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setPicked(current => (current === null ? [] : null))}
              aria-pressed={picking}
              aria-label={t('galleryPage.select')}
              className={`${TOOLBAR_BTN} ${toolbarIdle(isDark)}`}
            >
              <SquareCheck className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t('galleryPage.select')}</span>
            </button>
          )}

          {/* View: layout (Grid or Mosaic) and sort order, the same menu as the Library page. */}
          <div ref={viewRef} className="relative">
            <button
              type="button"
              onClick={() => setViewOpen(o => !o)}
              aria-haspopup="dialog"
              aria-expanded={viewOpen}
              aria-label={t('gallery.view')}
              className={`${TOOLBAR_BTN} ${toolbarIdle(isDark)}`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span className="hidden sm:inline">{t('gallery.view')}</span>
              {(mosaicOn || sortKey !== DEFAULT_SORT) && <span className="w-1.5 h-1.5 rounded-full bg-accent-400" aria-hidden="true" />}
            </button>
            {viewOpen && (
              <div className={`${POPOVER} w-[22rem] max-w-[calc(100vw-2rem)] p-4 space-y-4 ${popoverSurface(isDark)}`}>
                <FilterSection title={t('mosaic.layout')} isDark={isDark}>
                  {([
                    { mode: 'grid' as const, icon: LayoutGrid, label: t('mosaic.grid') },
                    { mode: 'mosaic' as const, icon: LayoutDashboard, label: t('mosaic.mosaic') },
                  ]).map(opt => (
                    <Pill kind="choice" key={opt.mode} active={layoutMode === opt.mode} isDark={isDark} onClick={() => applyLayout(opt.mode)}>
                      <opt.icon className="w-3.5 h-3.5 inline -mt-0.5 mr-1.5" aria-hidden="true" />
                      {opt.label}
                    </Pill>
                  ))}
                </FilterSection>
                <FilterSection title={t('gallery.sortBy')} isDark={isDark}>
                  {SORT_OPTIONS.map(opt => (
                    <Pill kind="choice" key={opt.value} active={sortKey === opt.value} isDark={isDark} onClick={() => applySort(opt.value)}>
                      {t(opt.labelKey)}
                    </Pill>
                  ))}
                </FilterSection>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Results line: only while something narrows the grid, since the header already carries the totals. */}
      {!isLoading && !error && images && anyFilterActive && (
        <div className={`-mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          <span className="tabular-nums">{t('galleryPage.countOf', { shown: formatNumber(filtered.length), count: images.length, total: formatNumber(images.length) })}</span>
          {(processedOnly || favoritesOnly) && (
            <span>
              <span aria-hidden="true" className="mr-2">·</span>
              {processedOnly && favoritesOnly
                ? t('galleryPage.either', { a: t('galleryPage.showProcessed'), b: t('galleryPage.favorites') })
                : processedOnly ? t('galleryPage.showProcessed') : t('galleryPage.favorites')}
            </span>
          )}
          {typeLabel && (
            <button
              type="button"
              onClick={() => selectType(ALL_FILTER_ID, { replace: true })}
              aria-label={t('galleryPage.removeFilter', { name: typeLabel })}
              className={`inline-flex items-center gap-1.5 pl-3 pr-2 py-1 rounded-full text-sm font-medium transition-colors ${FILTER_ON}`}
            >
              {typeLabel}
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={clearAllActive}
            className={`px-2 py-1 rounded-lg ${isDark ? 'text-slate-500 hover:text-slate-300' : 'text-slate-400 hover:text-slate-600'}`}
          >
            {t('galleryPage.clearFilters')}
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3">
          <p role="status" className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('galleryPage.loadingImages')}</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {Array.from({ length: 18 }).map((_, i) => (
              <div key={i} className={`rounded-xl overflow-hidden border aspect-square ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
                <div className="w-full h-full img-placeholder" />
              </div>
            ))}
          </div>
        </div>
      ) : error ? (
        <LoadFailure
          isDark={isDark}
          isFetching={isImagesFetching}
          message={error instanceof Error ? error.message : t('galleryPage.loadErrorFallback')}
          onRetry={() => void refetchImages()}
          showLog={isAdmin}
        />
      ) : filtered.length > 0 && mosaicOn ? (
        <div className="space-y-2">
          <MosaicWall
            tiles={mosaicTiles}
            onOpen={openMosaicTile}
            labelsStorageKey={MOSAIC_LABELS_STORAGE_KEY}
            ariaLabel={t('mosaic.picturesLabel')}
            shareFileBase="nebulis-gallery"
          />
          <p className="text-xs text-slate-500">
            {mosaicImages.length < filtered.length
              ? t('mosaic.showing', { shown: mosaicImages.length, total: filtered.length })
              : t('mosaic.hint')}
          </p>
        </div>
      ) : filtered.length > 0 ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {gridImages.map((img) => (
              <ImageCard
                key={img.path} image={img} isDark={isDark}
                onOpen={picking ? handlePickImage : handleOpenImage}
                onToggleFavorite={handleToggleFavorite}
                selected={picked ? picked.includes(img.albumImageId ?? '') : undefined}
              />
            ))}
          </div>
          {gridHasMore && <div ref={setGridSentinel} aria-hidden="true" className="h-px" />}
        </>
      ) : (
        <div className={`text-center py-20 space-y-6 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          <div className={`inline-flex p-6 rounded-full ${isDark ? 'bg-slate-900' : 'bg-slate-100'}`}>
            {emptyKind === 'favorites' ? <Star className="w-12 h-12 opacity-40" />
              : emptyKind === 'processed' ? <Sparkles className="w-12 h-12 opacity-40" />
              : <Images className="w-12 h-12 opacity-40" />}
          </div>
          <div className="space-y-2">
            <p className={`text-xl font-semibold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
              {emptyKind === 'favorites' ? t('galleryPage.noFavoritedYet')
                : emptyKind === 'processed' ? t('galleryPage.noProcessedYet')
                : anyFilterActive ? t('galleryPage.noMatchFilters')
                : t('galleryPage.noImagesInLibrary')}
            </p>
            {(search || effectiveFilterId !== ALL_FILTER_ID || processedOnly || favoritesOnly) && (
              <button
                type="button"
                onClick={() => { setSearch(''); clearAllActive(); }}
                className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium ring-1 ring-inset transition-colors ${toolbarIdle(isDark)}`}
              >
                <X className="w-4 h-4" />
                {t('galleryPage.clearFilters')}
              </button>
            )}
            {(emptyKind || !anyFilterActive) && (
              <p className="text-sm max-w-sm mx-auto">
                {emptyKind === 'favorites' ? t('galleryPage.starToFavorite')
                  : emptyKind === 'processed' ? t('galleryPage.uploadProcessedHint')
                  : t('galleryPage.importFromTelescopeHint')}
              </p>
            )}
          </div>
        </div>
      )}
      </>
      )}
      </TourAnchor>

      {picked && (
        <div className={`sticky bottom-4 z-20 mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-3 rounded-2xl border px-4 py-3 shadow-2xl ${popoverSurface(isDark)}`}>
          <span role="status" className={`text-sm tabular-nums ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{t('galleryPage.selectedCount', { count: picked.length })}</span>
          <button type="button" className={buttonClass('ghost', 'md', isDark)} onClick={() => setPicked(null)}>{t('sharing.cancel')}</button>
          <button
            type="button"
            className={buttonClass('primary', 'md', isDark)}
            disabled={picked.length === 0}
            onClick={() => openAddToAlbum({ ids: picked, title: '' })}
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> {t('imageViewer.addToAlbum')}
          </button>
        </div>
      )}

      {viewerIndex !== null && filtered.length > 0 && (
        <ImageViewer
          images={filtered} initialIndex={viewerIndex}
          isAdmin={isAdmin}
          onClose={() => setViewerIndex(null)}
          onToggleFavorite={handleToggleFavorite}
          onEditImage={img => {
            // A processed picture saves over its own row (and keeps its prior states as
            // History); a raw JPEG can be replaced in its night.
            const hasNight = img.date !== 'unknown';
            setEditRequest({
              url: img.downloadUrl,
              name: img.name,
              sourceKind: img.isProcessed ? 'processed' : 'telescope',
              overwriteTarget: img.isProcessed
                ? (img.recordId ? { kind: 'processed', id: img.recordId } : undefined)
                : hasNight && /\.jpe?g$/i.test(img.name)
                  ? { kind: 'telescope', path: img.path }
                  : undefined,
              objectId: img.objectId,
              date: hasNight ? img.date : null,
            });
          }}
        />
      )}

      <ObjectImageEditor
        request={editRequest}
        onClose={() => setEditRequest(null)}
        // Stay in the viewer: the invalidated image list comes back with the
        // edited file's newly stamped URLs, and ImageViewer reads it live.
        onSaved={() => invalidatePictureQueries(queryClient)}
      />
    </div>
  );
}
