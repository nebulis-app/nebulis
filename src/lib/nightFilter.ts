/** The filter a night was shot through, set by hand (server/lib/library/nightFilter.ts). */

/** The names worth offering: the user's filters in Gear, their aliases' names, and the filters the files name. */
export function filterSuggestions(gearFilters: string[], aliasNames: string[], fileFilters: string[]): string[] {
  const seen = new Map<string, string>();
  for (const name of [...gearFilters, ...aliasNames, ...fileFilters]) {
    const clean = name.replace(/\s+/g, ' ').trim();
    if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** Names that mean "no filter", as server/lib/library/integration.ts reads them (compared without case, spaces, - or _). */
const NO_FILTER_KEYS = new Set(['', 'none', 'nofilter', 'na', 'n/a', 'null']);

/** The filters a night's sub-frames name, once each: "None" and the like are no filter, so they are left out. */
export function namedFileFilters(raw: (string | null | undefined)[]): string[] {
  const seen = new Map<string, string>();
  for (const name of raw) {
    const clean = (name ?? '').replace(/\s+/g, ' ').trim();
    if (NO_FILTER_KEYS.has(clean.toLowerCase().replace(/[\s\-_]+/g, ''))) continue;
    if (!seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean);
  }
  return [...seen.values()];
}
