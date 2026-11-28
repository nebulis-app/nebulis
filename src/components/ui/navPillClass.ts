/**
 * The one look for the labeled controls at the right of the top bar (telescope status, observing location): 36px tall,
 * 12px corners, no outline or fill at rest, so they sit as quietly as the nav links and the Settings icon. State is
 * carried by the icon's color, never by the pill, so neighbors always match.
 */
export function navPillClass(isDark: boolean): string {
  return `h-9 rounded-xl text-sm font-medium select-none transition disabled:opacity-50 ${isDark ? 'text-slate-300' : 'text-slate-600'}`;
}

/** Added to a pill that can be pressed: a fill on hover, and one that stays while its menu is open. */
export function navPillPressableClass(isDark: boolean, open: boolean): string {
  if (open) return isDark ? 'bg-slate-800 text-slate-100' : 'bg-slate-200 text-slate-800';
  return isDark ? 'hover:bg-slate-800/60 hover:text-slate-100' : 'hover:bg-slate-100 hover:text-slate-800';
}
