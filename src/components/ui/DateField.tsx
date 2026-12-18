/**
 * The one date field: a native date input with its browser chrome replaced by the standard input look and a
 * muted calendar mark. The native control stays for the keyboard and the phone's own picker. Use this instead of
 * a bare date input.
 */
import { useRef } from 'react';
import type { InputHTMLAttributes } from 'react';
import { CalendarDays } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getInputClass } from './formClasses';

interface DateFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  /** Classes for the wrapper, for width and alignment. The input fills it. */
  wrapperClassName?: string;
  /** Classes for the input itself, overriding the standard input look when a caller needs its own sizing. */
  className?: string;
}

export function DateField({ value, onChange, wrapperClassName = '', className, ...rest }: DateFieldProps) {
  const { isDark } = useTheme();
  const inputRef = useRef<HTMLInputElement>(null);
  const inputClass = `${getInputClass(isDark)} ${className ?? ''}`.trim();
  return (
    <span className={`relative inline-flex items-center ${wrapperClassName}`.trim()}>
      <input
        ref={inputRef}
        type="date"
        value={value}
        onChange={e => onChange(e.target.value)}
        className={`${inputClass} w-full appearance-none pr-10 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-0`}
        {...rest}
      />
      <CalendarDays
        aria-hidden="true"
        className={`pointer-events-none absolute right-3 h-4 w-4 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
      />
    </span>
  );
}
