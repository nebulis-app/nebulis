import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import {
  getObjectMedia,
  type MediaGroupBy, type MediaItem, type MediaSort, type MediaTabId, type ObjectMedia,
} from '../../lib/api/library';
import { everyMember } from '../../lib/unionList';

const PAGE_SIZE = 120;

/** The lib/api media unions have no runtime arrays, so the lists live here —
 *  compile-checked to name every member, and shared with MediaToolbar so the
 *  URL parser and the pickers can't drift apart. Order is display order. */
/** The media tabs, plus Nights: not a kind of file but the same pictures listed night by night. There is no Telescope
 *  tab: Images already holds the telescope's pictures, and an old `?tab=telescope` link opens it. */
export type ViewTabId = Exclude<MediaTabId, 'telescope'> | 'nights';
export type MediaCounts = Record<ViewTabId, number>;
export const MEDIA_TABS = everyMember<ViewTabId>()(['all', 'nights', 'sub', 'processed', 'project', 'video']);
/** Observation is a grouping the Nights tab asks the server for; it has no heading style of its own, so it is not offered here. */
export const MEDIA_GROUPS = everyMember<Exclude<MediaGroupBy, 'observation'>>()(['none', 'night', 'telescope', 'filter', 'panel', 'type']);
export const MEDIA_SORTS = everyMember<MediaSort>()(['newest', 'oldest', 'time']);

export interface MediaViewState {
  tab: ViewTabId;
  group: MediaGroupBy;
  sort: MediaSort;
  telescope: string;
  filter: string;
  night: string;
  format: string;
  favorites: boolean;
}

/** URL param names, so a view survives refresh / back / a shared link. The
 *  defaults are left out of the URL to keep it short. */
const PARAM = {
  tab: 'tab', group: 'group', sort: 'sort', telescope: 'scope',
  filter: 'filter', night: 'night', format: 'format', favorites: 'fav',
} as const satisfies Record<keyof MediaViewState, string>;

/** PARAM has exactly MediaViewState's keys (enforced above), so membership in
 *  PARAM proves a string is a view-state key. */
function isViewKey(key: string): key is keyof MediaViewState {
  return Object.hasOwn(PARAM, key);
}

const DEFAULTS: MediaViewState = {
  tab: 'all', group: 'none', sort: 'newest', telescope: '', filter: '', night: '', format: '', favorites: false,
};

/** Sub-frames and Nights are read night by night. Every other tab, All included, stays one grid until the user groups it. */
export function defaultGroupFor(tab: ViewTabId): MediaGroupBy {
  return tab === 'sub' || tab === 'nights' ? 'night' : 'none';
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.find(a => a === value) ?? fallback;
}

/** The URL parameter naming the plugin tab open on the object page (`<pluginId>/<entryId>`), if any. */
export const PLUGIN_TAB_PARAM = 'plugin';

export function useObjectMedia(objectId: string) {
  const [searchParams, setSearchParams] = useSearchParams();

  const state = useMemo<MediaViewState>(() => {
    const tab = oneOf(searchParams.get(PARAM.tab), MEDIA_TABS, DEFAULTS.tab);
    // The Subframes tab is the review: one night at a time, in the review's own list. Telescope, light filter, format,
    // favorites and a grouping other than night do not reach that list, so the tab ignores them (a link or another
    // tab's setting cannot change its counts behind the person's back) and offers no controls for them.
    const review = tab === 'sub';
    return {
      tab,
      group: review ? 'night' : oneOf(searchParams.get(PARAM.group), MEDIA_GROUPS, defaultGroupFor(tab)),
      sort: oneOf(searchParams.get(PARAM.sort), MEDIA_SORTS, DEFAULTS.sort),
      telescope: review ? '' : searchParams.get(PARAM.telescope) ?? '',
      filter: review ? '' : searchParams.get(PARAM.filter) ?? '',
      night: searchParams.get(PARAM.night) ?? '',
      format: review ? '' : searchParams.get(PARAM.format) ?? '',
      favorites: review ? false : searchParams.get(PARAM.favorites) === '1',
    };
  }, [searchParams]);

  const update = useCallback((patch: Partial<MediaViewState>) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      const from = oneOf(prev.get(PARAM.tab), MEDIA_TABS, DEFAULTS.tab);
      const tab = patch.tab ?? from;
      // The night picked on Sub-frames is that tab's page, not a filter: leaving the tab leaves the night behind, so
      // Projects is never "filtered" to a night it has nothing to do with. A caller that sends a night along keeps it.
      if (patch.tab !== undefined && patch.tab !== from && from === 'sub' && patch.night === undefined) next.delete(PARAM.night);
      // Picking a tab leaves a plugin's tab (ObjectMediaView's `plugin` parameter), even the tab already underneath it.
      if (patch.tab !== undefined) next.delete(PLUGIN_TAB_PARAM);
      for (const key of Object.keys(patch)) {
        if (!isViewKey(key)) continue;
        const value = patch[key];
        const name = PARAM[key];
        const fallback = key === 'group' ? defaultGroupFor(tab) : DEFAULTS[key];
        if (value === fallback || value === '' || value === false) next.delete(name);
        else next.set(name, value === true ? '1' : String(value));
      }
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const clearFilters = useCallback(
    () => update({ telescope: '', filter: '', night: '', format: '', favorites: false }),
    [update],
  );

  const activeFilterCount =
    (state.telescope ? 1 : 0) + (state.filter ? 1 : 0) + (state.night ? 1 : 0)
    + (state.format ? 1 : 0) + (state.favorites ? 1 : 0);

  const query = useInfiniteQuery({
    queryKey: ['object-media', objectId, state],
    enabled: !!objectId,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => getObjectMedia(objectId, {
      kind: state.tab === 'nights' ? 'all' : state.tab,
      // The Nights tab asks for observations (a night at one exposure) and folds them back into nights itself.
      group: state.tab === 'nights' ? 'observation' : state.group,
      sort: state.sort,
      telescope: state.telescope,
      filter: state.filter,
      night: state.night,
      format: state.format,
      favorites: state.favorites,
      offset: pageParam,
      limit: PAGE_SIZE,
    }),
    getNextPageParam: last => last.nextOffset ?? undefined,
    // Keep the grid on screen while a filter change loads, so it does not
    // flash empty between every click.
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });

  const pages = query.data?.pages;
  const first: ObjectMedia | undefined = pages?.[0];
  const items = useMemo<MediaItem[]>(() => pages?.flatMap(p => p.items) ?? [], [pages]);
  const counts = useMemo<MediaCounts | undefined>(
    () => (first ? { ...first.counts, nights: first.nightCount } : undefined),
    [first],
  );
  // The tab badges: the whole object whatever is filtered, so the Sub-frames tab never reads 113 beside a banner of 931.
  const totals = useMemo<MediaCounts | undefined>(
    () => (first ? { ...(first.totals ?? first.counts), nights: first.nightCount } : undefined),
    [first],
  );

  return {
    state, update, clearFilters, activeFilterCount,
    counts, totals, facets: first?.facets, groups: first?.groups ?? [],
    items, total: first?.total ?? 0,
    isLoading: query.isLoading,
    isError: query.isError,
    isFetching: query.isFetching,
    isPlaceholder: query.isPlaceholderData,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    fetchNextPage: query.fetchNextPage,
    refetch: query.refetch,
  };
}
