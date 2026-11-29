import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowUpDown, Check } from 'lucide-react';
import { useClickOutside } from '../../hooks/useClickOutside';
import { POPOVER, TOOLBAR_BTN, popoverSurface } from './toolbarStyles';
import { toolbarIdle } from './selection';

interface Props<T extends string> {
  isDark: boolean;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  /** The button's accessible name. It shows only the current choice, and only an icon on a phone. */
  ariaLabel: string;
  /** Classes for the wrapper, for the toolbar's own spacing. */
  className?: string;
}

/**
 * The sort control of a list toolbar: a button showing the current order, and a menu with a check on it. It stands in
 * for a native select, so it keeps what one gives the keyboard: opening lands on the current choice, the arrow keys
 * move, and picking or Escape puts focus back on the button.
 */
export function SortMenu<T extends string>({ isDark, value, options, onChange, ariaLabel, className = '' }: Props<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useClickOutside(rootRef, close, { enabled: open });

  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }, [open]);

  function closeAndReturnFocus() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  function onKeyDown(e: ReactKeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeAndReturnFocus();
      return;
    }
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
    const at = items.findIndex(item => item === document.activeElement);
    const next = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  }

  const current = options.find(o => o.value === value)?.label;

  return (
    // The keys are handled here so they work from the button and from the options alike.
    <div ref={rootRef} className={`relative shrink-0 ${className}`} onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className={`${TOOLBAR_BTN} h-10 ${toolbarIdle(isDark)}`}
      >
        <ArrowUpDown className="h-4 w-4" aria-hidden />
        <span className="sr-only sm:not-sr-only">{current}</span>
      </button>
      {open && (
        <div ref={listRef} role="listbox" aria-label={ariaLabel} className={`${POPOVER} w-52 overflow-hidden ${popoverSurface(isDark)}`}>
          {options.map(option => {
            const selected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => { onChange(option.value); closeAndReturnFocus(); }}
                className={`flex w-full items-center justify-between px-4 py-2.5 text-left text-sm transition-colors ${
                  selected
                    ? isDark ? 'bg-slate-800 text-white' : 'bg-slate-50 text-slate-900'
                    : isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                {option.label}
                {selected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
