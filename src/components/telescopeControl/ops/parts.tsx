/** Small pieces the control center panels share. */
import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CheckLevel } from '../../../lib/scopeReadiness';
import { formatNumber } from '../../../lib/formatLocale';
import { Sparkline } from './Sparkline';

const LEVEL_STYLE: Record<CheckLevel, { icon: LucideIcon; className: string }> = {
  ok: { icon: CheckCircle2, className: 'text-emerald-500' },
  warn: { icon: AlertTriangle, className: 'text-amber-500' },
  fail: { icon: XCircle, className: 'text-red-500' },
  info: { icon: Info, className: 'text-slate-400' },
};

/** The status mark for a check. Color carries the level, and the label says it for a screen reader. */
export function LevelIcon({ level, className = 'h-4 w-4' }: { level: CheckLevel; className?: string }) {
  const { t } = useTranslation('settings');
  const { icon: Icon, className: tone } = LEVEL_STYLE[level];
  return <Icon className={`${className} shrink-0 ${tone}`} role="img" aria-label={t(`telescopeControl.ops.level.${level}`)} />;
}

/** A label and its figure, as a definition list row. */
export function Fact({ isDark, label, children }: { isDark: boolean; label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className={isDark ? 'text-slate-400' : 'text-slate-500'}>{label}</dt>
      <dd className="text-right font-display font-medium tabular-nums">{children}</dd>
    </div>
  );
}

/** A horizontal bar filled to `value` out of `max`. */
export function Meter({ isDark, value, max, label, tone = 'accent' }: { isDark: boolean; value: number; max: number; label: string; tone?: 'accent' | 'warn' | 'fail' }) {
  const fill = tone === 'fail' ? 'bg-red-500' : tone === 'warn' ? 'bg-amber-500' : 'bg-accent-500';
  const percent = Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      className={`h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}
    >
      <div className={`h-full rounded-full ${fill}`} style={{ width: `${percent}%` }} />
    </div>
  );
}

/** A quiet bordered block inside a panel. */
export function Well({ isDark, title, children, className = '' }: { isDark: boolean; title?: string; children: ReactNode; className?: string }) {
  return (
    <div className={`space-y-2 rounded-xl border p-3 ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'} ${className}`}>
      {title && <h3 className={`font-display text-[0.8125rem] font-semibold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{title}</h3>}
      {children}
    </div>
  );
}

/** A trend with its range written out, so a flat line and a steep one can be told apart. The dot on the line is the latest reading. */
export function Trend({ isDark, values, label, caption, unit, min, max, height = 40, hideWhenFlat = false }: { isDark: boolean; values: Array<number | null>; label: string; /** A short visible name above the line; `label` stays the screen-reader description. */ caption?: string; unit: string; min?: number; max?: number; height?: number; /** A reading that never moved draws a line with nothing to say, so it is left out. */ hideWhenFlat?: boolean }) {
  const { t } = useTranslation('settings');
  const known = values.filter((v): v is number => v !== null);
  if (known.length < 2) return null;
  const low = Math.min(...known);
  const high = Math.max(...known);
  if (hideWhenFlat && high - low < 1e-9) return null;
  const f = (n: number) => `${formatNumber(n, { maximumFractionDigits: 1 })}${unit}`;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <div className="space-y-1">
      <p className={`flex flex-wrap items-baseline justify-between gap-x-2 text-[0.6875rem] ${muted}`}>
        {caption && <span>{caption}</span>}
        <span className="ml-auto tabular-nums">{t('telescopeControl.ops.system.range', { low: f(low), high: f(high) })}</span>
      </p>
      <Sparkline values={values} min={min} max={max} label={label} height={height} />
    </div>
  );
}
