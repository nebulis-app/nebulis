/** The pieces every Setup panel builds its rows from: a labeled row, one switch and one number field, so they all look and line up the same. */
import { useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Tip } from '../../ui/Tip';
import { inputClasses } from '../styles';
import { commitNumber } from './helpers';

/** The one switch on the Setup tab. Amber while on. */
export function Switch({ isDark, checked, onChange, label, disabled = false }: { isDark: boolean; checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition disabled:cursor-not-allowed disabled:opacity-40 ${checked ? 'bg-accent-500' : isDark ? 'bg-slate-700' : 'bg-slate-300'}`}
    >
      <span aria-hidden="true" className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : ''}`} />
    </button>
  );
}

/** A label (with an optional hint tooltip) on the left and its control in a column of one fixed width on the right. */
export function SettingRow({ isDark, label, hint, children }: { isDark: boolean; label: string; hint?: string; children: ReactNode }) {
  const text = <span className={`font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{label}</span>;
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 px-3 py-1.5 text-[0.8125rem]">
      <div className="min-w-0">
        {hint ? (
          <Tip text={hint} focusable className="inline-flex cursor-help items-center gap-1">
            {text}
            <Info className="h-3 w-3 opacity-50" aria-hidden="true" />
          </Tip>
        ) : text}
      </div>
      <div className="flex w-36 shrink-0 flex-col items-end gap-0.5">{children}</div>
    </div>
  );
}

/** A whole number with its unit inside the field. Saves on blur or Enter, clamped to the range; Escape puts the saved number back. */
export function NumberField({ isDark, label, value, min, max, unit, helper, disabled = false, onCommit }: {
  isDark: boolean; label: string; value: number; min: number; max: number; unit?: string; helper?: string; disabled?: boolean; onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // What was just committed, shown until the save lands so the box does not flick back to the old number meanwhile.
  const [held, setHeld] = useState<number | null>(null);
  // Once the field is free again the save is over: the saved number is what shows, whether the change took or not.
  const [wasDisabled, setWasDisabled] = useState(disabled);
  if (wasDisabled !== disabled) {
    setWasDisabled(disabled);
    if (!disabled) setHeld(null);
  }
  const shown = draft ?? String(held ?? value);
  const commit = () => {
    const next = commitNumber(shown, value, min, max);
    setDraft(null);
    if (next === null) return;
    setHeld(next);
    onCommit(next);
  };
  return (
    <>
      <span className="relative inline-flex w-full items-center">
        <input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          aria-label={label}
          value={shown}
          disabled={disabled}
          onChange={e => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={e => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setDraft(null);
          }}
          // The unit slot is always reserved, so the numbers in a column end at the same place whether or not they carry a unit. The browser's
          // spin arrows are left out: they sat on top of the unit, and the arrow keys still step the number.
          className={`${inputClasses(isDark)} w-full pr-14 text-right font-mono tabular-nums disabled:opacity-50 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
        />
        {unit && <span className={`pointer-events-none absolute right-3 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{unit}</span>}
      </span>
      {helper && <span className={`text-[0.6875rem] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{helper}</span>}
    </>
  );
}
