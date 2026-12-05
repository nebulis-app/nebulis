/** Shared Tailwind class builders for the telescope control panels. */

export function panelClasses(isDark: boolean): string {
  return `rounded-2xl border p-4 space-y-3 ${isDark ? 'border-slate-700/60 bg-slate-900/50' : 'border-slate-200 bg-white'}`;
}

/** The chosen one in a row of choices: a plain light (or dark) fill, not amber, so amber stays on the one action. */
export function selectedClasses(isDark: boolean): string {
  return isDark ? 'bg-slate-100 text-slate-900 hover:bg-white' : 'bg-slate-800 text-white hover:bg-slate-700';
}

export function buttonClasses(isDark: boolean, tone: 'neutral' | 'accent' | 'quiet' | 'danger' | 'dangerOutline' | 'selected' = 'neutral'): string {
  const base = 'inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium transition disabled:opacity-40 disabled:cursor-not-allowed';
  // An amber button that cannot be used turns neutral: a faded amber comes out olive-brown with text nobody can read.
  if (tone === 'accent') return `${base} bg-action text-action-ink hover:bg-action-hover disabled:opacity-100 ${isDark ? 'disabled:bg-slate-700/60 disabled:text-slate-400' : 'disabled:bg-slate-200 disabled:text-slate-400'}`;
  // The quiet amber button (design reference): for an action that repeats down a list, so amber stays on the one main action.
  if (tone === 'quiet') return `${base} bg-accent-400/15 text-accent-400 ring-1 ring-accent-500/30 hover:bg-accent-400/25 disabled:opacity-100 disabled:ring-0 ${isDark ? 'disabled:bg-slate-700/60 disabled:text-slate-400' : 'disabled:bg-slate-200 disabled:text-slate-400'}`;
  if (tone === 'selected') return `${base} ${selectedClasses(isDark)}`;
  if (tone === 'dangerOutline') return `${base} border ${isDark ? 'border-red-500/60 text-red-400 hover:bg-red-500/10' : 'border-red-300 text-red-700 hover:bg-red-50'}`;
  if (tone === 'danger') return `${base} bg-red-600 text-white hover:bg-red-700`;
  return `${base} ${isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`;
}

export function inputClasses(isDark: boolean): string {
  return `rounded-xl border px-2.5 py-1.5 text-sm ${isDark ? 'border-slate-700 bg-slate-950 text-slate-100' : 'border-slate-300 bg-white text-slate-900'}`;
}

/** One gauge inside the status card. Shared with the readiness gauge, which is a button. */
export const VITAL_CELL = '@container block h-full min-w-0 rounded-lg px-1.5 py-1 [@media(max-height:760px)]:py-0.5';

export const VITAL_LABEL = 'flex items-center gap-1 truncate text-[0.625rem] font-medium uppercase leading-tight tracking-[0.12em]';

/** The small uppercase label that sits above or beside a value (the reference's micro-label). Pair with a muted color. */
export const MICRO_LABEL = 'text-[0.6875rem] font-medium uppercase tracking-[0.12em]';

/** The card the gauges sit in. It hides itself when it has nothing in it. */
export function statusCardClasses(isDark: boolean): string {
  // On a short laptop the gauges save four pixels top and bottom; without it the page can overflow 1280x720 by a hair, which brings a
  // scrollbar that narrows the viewport below the xl breakpoint and takes away the very overflow rules that kept it contained.
  return `space-y-1 rounded-2xl border p-1.5 [@media(max-height:760px)]:p-0.5 empty:hidden ${isDark ? 'divide-y divide-slate-800 border-slate-800 bg-slate-900' : 'divide-y divide-slate-200 border-slate-200 bg-white'}`;
}

/** Example coordinates shown as input placeholders. Not translated: they are notation, not words. */
export const RA_EXAMPLE = '05h 35m 16s';
export const DEC_EXAMPLE = '-05° 23′ 23″';
