/** Class builder behind ui/Button.tsx, for links and other elements that must look like a button. */

export type ButtonVariant = 'primary' | 'quiet' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm';

const BASE =
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-xl whitespace-nowrap transition-colors duration-150 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 disabled:cursor-not-allowed';

const SIZES: Record<ButtonSize, string> = {
  md: 'h-10 px-4 text-sm',
  sm: 'h-8 px-3 text-xs',
};

/**
 * A button that is off changes color and is never faded: fading takes the label down with the fill until it cannot
 * be read. Do not add a `disabled:opacity-*` on top.
 */
function off(variant: ButtonVariant, isDark: boolean): string {
  // Important, because Space recolors `.text-slate-*` and `.text-accent-*` with rules a plain variant loses to.
  const label = 'disabled:text-action-off!';
  if (variant === 'primary') {
    return isDark
      ? `disabled:bg-slate-800 ${label} disabled:ring-1 disabled:ring-inset disabled:ring-slate-600`
      : `disabled:bg-slate-100 ${label} disabled:ring-1 disabled:ring-inset disabled:ring-slate-300`;
  }
  if (variant === 'ghost') return `disabled:bg-transparent ${label}`;
  const edge = `disabled:bg-transparent disabled:ring-1 disabled:ring-inset ${isDark ? 'disabled:ring-slate-700' : 'disabled:ring-slate-200'}`;
  if (variant === 'danger') return `${edge} ${isDark ? 'disabled:text-red-400/75' : 'disabled:text-red-700/75'}`;
  return `${edge} ${label}`;
}

/** An action set as a link, for the heading or last line of a panel where a filled button would be one box too many. */
export const textLinkClass = (isDark: boolean) =>
  `font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'text-accent-400' : 'text-accent-700'}`;

export function buttonClass(variant: ButtonVariant, size: ButtonSize, isDark: boolean, className = ''): string {
  // The weight is set per variant, not in BASE: two font-weight utilities on one element resolve by stylesheet
  // order, not class order, so a BASE weight silently beat the medium the secondary and ghost variants asked for.
  const tone: Record<ButtonVariant, string> = {
    primary: 'bg-action text-action-ink font-semibold hover:bg-action-hover',
    quiet: isDark
      ? 'bg-accent-400/15 text-accent-400 font-semibold ring-1 ring-inset ring-accent-500/30 hover:bg-accent-400/25'
      : 'bg-accent-500/10 text-accent-600 font-semibold ring-1 ring-inset ring-accent-500/30 hover:bg-accent-500/20',
    secondary: isDark
      ? 'bg-slate-800/70 text-slate-200 font-medium hover:bg-slate-700/70'
      : 'bg-slate-100 text-slate-700 font-medium hover:bg-slate-200',
    ghost: isDark
      ? 'text-slate-300 font-medium hover:bg-slate-800 hover:text-slate-100'
      : 'text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900',
    danger: isDark
      ? 'bg-red-500/10 text-red-400 font-semibold ring-1 ring-inset ring-red-500/30 hover:bg-red-500/20'
      : 'bg-red-50 text-red-700 font-semibold ring-1 ring-inset ring-red-200 hover:bg-red-100',
  };
  return `${BASE} ${SIZES[size]} ${tone[variant]} ${off(variant, isDark)} ${className}`.trim();
}
