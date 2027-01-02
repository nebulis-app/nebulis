/** The orders of the Not in a project list. The page's Sort button picks one. */
export const LOOSE_SORTS = [
  { value: 'latest', labelKey: 'loose.sortLatest' },
  { value: 'time', labelKey: 'loose.sortTime' },
  { value: 'name', labelKey: 'loose.sortName' },
  { value: 'up', labelKey: 'loose.upTonight' },
] as const;
export type LooseSort = typeof LOOSE_SORTS[number]['value'];
