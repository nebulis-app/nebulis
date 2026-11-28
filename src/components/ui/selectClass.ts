/** Class builder behind ui/Select.tsx: the input look from design-reference.md section 6, for a dropdown. */

export type SelectSize = 'md' | 'sm';

/**
 * `appearance-none` is load-bearing. Safari draws a native select at its own height and ignores padding, so a
 * select styled like an input came out about 22px tall with Safari's own arrows. With the native look off the
 * box is ours in every browser, and Select draws the chevron that went with it. The right padding leaves room
 * for that chevron; it is pl/pr rather than px so it never depends on utility order.
 */
const BASE =
  'block w-full appearance-none cursor-pointer border transition-colors duration-150 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/30 ' +
  'disabled:cursor-not-allowed disabled:opacity-50';

const SIZES: Record<SelectSize, string> = {
  // 40px, 12px radius, 14px text: the input.
  md: 'h-10 rounded-xl pl-4 pr-10 text-sm',
  // 32px for compact rows (toolbars, control panels, an inline choice in a sentence), as Button's sm.
  sm: 'h-8 rounded-xl pl-3 pr-8 text-xs',
};

export function selectClass(size: SelectSize, isDark: boolean): string {
  const tone = isDark
    ? 'bg-slate-800/80 border-slate-700/80 text-slate-200 focus:border-accent-500/40'
    : 'bg-white border-slate-200 text-slate-800 focus:border-accent-400';
  return `${BASE} ${SIZES[size]} ${tone}`;
}

export function selectChevronClass(size: SelectSize, isDark: boolean): string {
  const place = size === 'md' ? 'right-3 h-4 w-4' : 'right-2.5 h-3.5 w-3.5';
  return `pointer-events-none absolute top-1/2 -translate-y-1/2 ${place} ${isDark ? 'text-slate-400' : 'text-slate-500'}`;
}
