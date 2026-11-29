/**
 * The selected and active looks, one for each job a control can have (the design rules for selection looks).
 * Pick by what the control does, never by which page it is on, and do not write these out again on a page.
 * The theme-dependent amber lives in index.css (.tab-active, .tab-count-active, .filter-on).
 */

/** Underline tab that is open. Pair with `border-b-2`. */
export const TAB_ACTIVE = 'tab-active';
/** The count pill beside the open tab. */
export const TAB_COUNT_ACTIVE = 'tab-count-active';

/** A choice that always has a value: chip, segment. Inverts on Light; Night repaints it through chip-selected. */
export function choiceSelected(isDark: boolean): string {
  return isDark ? 'chip-selected bg-slate-100 text-slate-900' : 'bg-slate-800 text-white';
}

/** A filter that is on: the Filters button, a pill inside its popover, a toolbar filter toggle, a removable chip. */
export const FILTER_ON = 'filter-on ring-1 ring-inset ring-accent-500/30';

/** A toolbar button at rest (Filters, Sort, View and their neighbors). */
export function toolbarIdle(isDark: boolean): string {
  return isDark
    ? 'bg-slate-800/70 text-slate-200 ring-slate-700 hover:bg-slate-800'
    : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-100';
}

/** The segmented control: its outline, and one segment. */
export function segmentGroup(isDark: boolean): string {
  return `inline-flex min-h-10 items-center gap-1 rounded-xl p-1 ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-300'}`;
}
export function segment(isDark: boolean, selected: boolean): string {
  return `inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
    selected ? choiceSelected(isDark) : isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-700 hover:bg-slate-100'
  }`;
}
