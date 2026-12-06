import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Info } from 'lucide-react';

/**
 * The few pieces every setup step is built from, so the five steps look like one flow.
 * Neutral on purpose: the design reference keeps amber for the primary button, progress,
 * ticked boxes and the focus ring, so nothing here uses it as decoration.
 */

/** Icon tile, title and one line under it. Always the same neutral tile: a step's icon says what the
 *  step is about, never which step it is. */
export function StepHeading({
  icon: Icon,
  title,
  subtitle,
  isDark,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  isDark: boolean;
}) {
  return (
    <div className="mb-5 flex items-center gap-3">
      <div
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
          isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'
        }`}
      >
        <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <h3 className={`font-display text-lg font-semibold leading-tight ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
          {title}
        </h3>
        <p className={`text-[0.8125rem] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{subtitle}</p>
      </div>
    </div>
  );
}

/** A quiet note. Advice is not a warning, so it is not amber. */
export function InfoNote({ isDark, children }: { isDark: boolean; children: ReactNode }) {
  return (
    <div
      className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[0.8125rem] leading-relaxed ${
        isDark ? 'border-slate-800 bg-slate-800/40 text-slate-400' : 'border-slate-200 bg-slate-50 text-slate-500'
      }`}
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

/** One tickable option: box, optional icon, label and a line of explanation. The whole row is the hit area. */
export function CheckOption({
  checked,
  onChange,
  icon: Icon,
  label,
  description,
  isDark,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  icon: LucideIcon;
  label: string;
  description: string;
  isDark: boolean;
}) {
  return (
    <label
      className={`flex min-h-[3rem] cursor-pointer items-center gap-3 px-3.5 py-3 transition-colors ${
        isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
        className="h-[18px] w-[18px] shrink-0 rounded-lg accent-accent-500"
      />
      <Icon className={`h-4 w-4 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className={`block text-sm font-medium ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{label}</span>
        <span className={`block text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{description}</span>
      </span>
    </label>
  );
}

/** The bordered container a list of CheckOptions (or review rows) sits in. */
export function OptionList({ isDark, children }: { isDark: boolean; children: ReactNode }) {
  return (
    <div
      className={`divide-y overflow-hidden rounded-2xl border ${
        isDark ? 'divide-slate-800 border-slate-800' : 'divide-slate-200 border-slate-200'
      }`}
    >
      {children}
    </div>
  );
}
