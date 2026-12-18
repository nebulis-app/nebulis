/* eslint-disable local/no-off-scale-radius -- a 16px checkbox takes 4px corners; 8px would make it a dot */
import type { ChangeEventHandler, InputHTMLAttributes, ReactNode } from 'react';
import { Check } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';

type Props = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** A muted second line under the label. */
  hint?: ReactNode;
  /** Extra classes for the row wrapper (for example row padding in a list). */
  className?: string;
  /** Names a standard box that sits in a row beside its own text, with no wrapper around the whole row. */
  ariaLabel?: string;
  /** Danger variant for a box that confirms or removes linked data. */
  tone?: 'default' | 'danger';
  /** Extra attributes for the native input when a caller needs click handlers or aria-describedby. */
  inputProps?: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'checked' | 'disabled' | 'onChange'>;
  /** Use instead of onChange when the native event is needed (for example Shift-click range selection). */
  onChangeEvent?: ChangeEventHandler<HTMLInputElement>;
} & ({ children: ReactNode; label?: undefined } | { children?: undefined; /** Names an icon-sized checkbox with no words beside it. */ label: string } | { children?: undefined; label?: undefined; ariaLabel: string });

/** An amber box with a dark check when ticked. The native input stays for keyboard and screen readers. */
export function Checkbox({ checked, onChange, disabled = false, hint, children, label, className = '', ariaLabel, tone = 'default', inputProps, onChangeEvent }: Props) {
  const { isDark } = useTheme();
  const layout = label
    ? '-m-2 h-10 w-10 shrink-0 justify-center'
    : `min-h-9 gap-3 text-sm ${hint ? 'items-start py-2' : 'items-center'} ${ariaLabel ? 'shrink-0' : ''} ${isDark ? 'text-slate-300' : 'text-slate-700'}`;
  const checkedFill = tone === 'danger' ? 'bg-danger-500 ring-transparent' : 'bg-accent-500 ring-transparent';
  return (
    <label className={`relative flex ${label ? 'items-center' : ''} ${disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'} ${layout} ${className}`.trim()}>
      <input
        type="checkbox"
        className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel ?? label}
        onChange={event => { if (onChangeEvent) onChangeEvent(event); else onChange(event.target.checked); }}
        {...inputProps}
      />
      <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] ring-1 ring-inset peer-focus-visible:ring-2 peer-focus-visible:ring-accent-500 ${hint ? 'mt-0.5' : ''} ${checked ? checkedFill : tone === 'danger' ? 'ring-red-500/60' : isDark ? 'ring-slate-600' : 'ring-slate-300'}`}>
        {checked && <Check className="h-3 w-3 text-slate-950" strokeWidth={3.5} aria-hidden="true" />}
      </span>
      {children != null && (
        <span>
          {children}
          {hint && <span className={`block text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{hint}</span>}
        </span>
      )}
    </label>
  );
}
