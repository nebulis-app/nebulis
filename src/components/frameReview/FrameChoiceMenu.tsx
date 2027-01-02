/**
 * One choice out of several, as a button in the frame list's row of filters: which night, or which filter. The button
 * names the current choice, and turns amber only once it narrows the list. A menu rather than a row of buttons, since a
 * project can have dozens of nights. A portal for the same reason as the Select menu beside it.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { usePopupKeys } from '../../hooks/usePopupKeys';
import { formatNumber } from '../../lib/formatLocale';

export interface FrameChoice {
  /** null is the "all" choice. */
  value: string | null;
  label: string;
  /** How many frames it would leave. */
  count: number;
}

const MENU_WIDTH = 220;

export function FrameChoiceMenu({ label, value, options, onChange }: {
  label: string;
  value: string | null;
  options: FrameChoice[];
  onChange: (value: string | null) => void;
}) {
  const { isDark } = useTheme();
  const [position, setPosition] = useState<{ top?: number; bottom?: number; left: number; maxHeight: number } | null>(null);
  const open = position !== null;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const onKeyDown = usePopupKeys({ open, containerRef: menuRef, triggerRef: buttonRef, onClose: () => setPosition(null) });

  const show = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8));
    const below = window.innerHeight - rect.bottom - 16;
    const above = rect.top - 16;
    setPosition(below >= 240 || below >= above
      ? { top: rect.bottom + 6, left, maxHeight: below }
      : { bottom: window.innerHeight - rect.top + 6, left, maxHeight: above });
  };

  useEffect(() => {
    if (!open) return undefined;
    const closeMenu = () => setPosition(null);
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node) && !buttonRef.current?.contains(e.target as Node)) closeMenu();
    };
    // The menu's own list scrolls too; only a scroll outside it closes the menu.
    const onScroll = (e: Event) => { if (!menuRef.current?.contains(e.target as Node)) closeMenu(); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', closeMenu);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', closeMenu);
    };
  }, [open]);

  const current = options.find(o => o.value === value) ?? options[0];
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? setPosition(null) : show())}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}: ${current.label}`}
        className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
          value !== null
            ? isDark ? 'border-accent-500/50 bg-accent-500/15 text-accent-300' : 'border-accent-400 bg-accent-50 text-accent-700'
            : isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
        }`}
      >
        {current.label}
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {position && createPortal(
        <div
          ref={menuRef}
          onKeyDown={onKeyDown}
          role="menu"
          aria-label={label}
          style={{ ...position, width: MENU_WIDTH }}
          className={`fixed z-[80] overflow-y-auto rounded-xl border py-1 shadow-xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
        >
          {options.map(o => (
            <button
              key={o.value ?? 'all'}
              type="button"
              role="menuitemradio"
              aria-checked={o.value === value}
              disabled={o.count === 0 && o.value !== value}
              onClick={() => { onChange(o.value); setPosition(null); buttonRef.current?.focus(); }}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs tabular-nums transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
                isDark ? 'text-slate-200 hover:bg-slate-800 focus-visible:bg-slate-800' : 'text-slate-700 hover:bg-slate-100 focus-visible:bg-slate-100'
              }`}
            >
              <Check className={`h-3.5 w-3.5 shrink-0 ${o.value === value ? '' : 'invisible'}`} aria-hidden="true" />
              {o.label}
              <span className={`ml-auto ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{formatNumber(o.count)}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
