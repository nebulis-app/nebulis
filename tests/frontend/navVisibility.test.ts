import { describe, it, expect } from 'vitest';
import { NAV_ITEMS, applyCatalogsMerge, applyDefaultSeeds, applyLibraryMerge, applyWishlistMerge, type NavItemId } from '../../src/hooks/useNavVisibility';

/**
 * The top nav's visibility defaults, which are localStorage-seeded rather than
 * plain fallbacks: most browsers already hold a `nebulis-nav-hidden` list, so a
 * changed default reaches an existing user only through the per-item seed flags
 * `applyDefaultSeeds` maintains. These tests pin the current defaults (Forecast
 * and Calibrations off) and the way seeding can go wrong: re-hiding an item a
 * user turned back on. They also pin the one-time Wishlist-into-Explore merge,
 * which must not leave someone who used Wishlist with no way to reach it.
 */
const FORECAST_SEED = 'nebulis-nav-forecast-default-seeded-v1';
const CALIBRATIONS_SEED = 'nebulis-nav-calibrations-default-seeded-v1';
const SKY_SEED = 'nebulis-nav-sky-default-seeded-v1';
const LOGBOOK_SEED = 'nebulis-nav-logbook-default-seeded-v1';
const LIBRARY_MERGE_SEED = 'nebulis-nav-gallery-merged-into-library-v1';
const WISHLIST_MERGE_SEED = 'nebulis-nav-wishlist-merged-into-explore-v1';

/** Stand-in for localStorage. */
function fakeStore(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    map,
  };
}

function ids(hidden: Set<NavItemId>): NavItemId[] {
  return [...hidden].sort();
}

describe('top nav visibility defaults', () => {
  it('hides Forecast, Calibrations, the sky map and Logbook on a browser with no storage', () => {
    const store = fakeStore();
    const { hidden } = applyDefaultSeeds(new Set(), store);

    expect(ids(hidden)).toEqual(['calibrations', 'forecast', 'logbook', 'sky']);
  });

  it('seeds each flag once, so a second pass changes nothing', () => {
    const store = fakeStore();
    const first = applyDefaultSeeds(new Set(), store);
    expect(first.changed).toBe(true);

    const second = applyDefaultSeeds(first.hidden, store);
    expect(second.changed).toBe(false);
    expect(ids(second.hidden)).toEqual(ids(first.hidden));
  });

  it('does not re-hide an item the user turned back on after its seed ran', () => {
    // Calibrations seeded off, then turned on by hand: the seed flag is set and
    // the stored list no longer carries the id. Seeding must not re-add it.
    const store = fakeStore({ [CALIBRATIONS_SEED]: '1', [FORECAST_SEED]: '1', [SKY_SEED]: '1', [LOGBOOK_SEED]: '1' });
    const { hidden, changed } = applyDefaultSeeds(new Set(['forecast']), store);

    expect(changed).toBe(false);
    expect(hidden.has('calibrations')).toBe(false);
  });
});

describe('Wishlist merged into Explore', () => {
  it('shows Explore for someone who kept Wishlist in the bar but had hidden Explore', () => {
    const store = fakeStore();
    const { hidden, changed } = applyWishlistMerge(['explore', 'forecast'], new Set(['explore', 'forecast']), store);

    expect(changed).toBe(true);
    expect(ids(hidden)).toEqual(['forecast']);
    expect(store.getItem(WISHLIST_MERGE_SEED)).toBe('1');
  });

  it('leaves Explore hidden when Wishlist was hidden too', () => {
    const store = fakeStore();
    const { hidden, changed } = applyWishlistMerge(['explore', 'wishlist'], new Set(['explore']), store);

    expect(changed).toBe(false);
    expect(hidden.has('explore')).toBe(true);
  });

  it('runs once, so hiding Explore again afterwards sticks', () => {
    const store = fakeStore({ [WISHLIST_MERGE_SEED]: '1' });
    const { hidden, changed } = applyWishlistMerge(['explore'], new Set(['explore']), store);

    expect(changed).toBe(false);
    expect(hidden.has('explore')).toBe(true);
  });
});

describe('Gallery and Albums merged into Library', () => {
  it('has one Library item and none for Gallery or Sharing', () => {
    const all = NAV_ITEMS.map(item => item.id as string);
    expect(all).toContain('library');
    expect(all).not.toContain('gallery');
    expect(all).not.toContain('shares');
  });

  it('shows Library for someone who kept Gallery in the bar but had hidden Library', () => {
    const store = fakeStore();
    const { hidden, changed } = applyLibraryMerge(['library', 'forecast'], new Set(['library', 'forecast']), store);

    expect(changed).toBe(true);
    expect(ids(hidden)).toEqual(['forecast']);
    expect(store.getItem(LIBRARY_MERGE_SEED)).toBe('1');
  });

  it('leaves Library hidden when Gallery was hidden too', () => {
    const { hidden, changed } = applyLibraryMerge(['library', 'gallery'], new Set(['library']), fakeStore());

    expect(changed).toBe(false);
    expect(hidden.has('library')).toBe(true);
  });

  it('runs once, so hiding Library again afterwards sticks', () => {
    const store = fakeStore({ [LIBRARY_MERGE_SEED]: '1' });
    const { hidden } = applyLibraryMerge(['library'], new Set(['library']), store);

    expect(hidden.has('library')).toBe(true);
  });
});

describe('Catalogs merged into Explore', () => {
  const CATALOGS_MERGE_SEED = 'nebulis-nav-catalogs-merged-into-explore-v1';

  it('has no Catalogs item of its own', () => {
    expect(NAV_ITEMS.map(item => item.id as string)).not.toContain('catalogs');
  });

  it('shows Explore for someone who kept Catalogs in the bar but had hidden Explore', () => {
    const store = fakeStore();
    const { hidden, changed } = applyCatalogsMerge(['explore', 'forecast'], new Set(['explore', 'forecast']), store);

    expect(changed).toBe(true);
    expect(ids(hidden)).toEqual(['forecast']);
    expect(store.getItem(CATALOGS_MERGE_SEED)).toBe('1');
  });

  it('leaves Explore hidden when Catalogs was hidden too', () => {
    const { hidden, changed } = applyCatalogsMerge(['explore', 'catalogs'], new Set(['explore']), fakeStore());

    expect(changed).toBe(false);
    expect(hidden.has('explore')).toBe(true);
  });

  it('runs once, so hiding Explore again afterwards sticks', () => {
    const store = fakeStore({ [CATALOGS_MERGE_SEED]: '1' });
    const { hidden } = applyCatalogsMerge(['explore'], new Set(['explore']), store);

    expect(hidden.has('explore')).toBe(true);
  });
});
