/**
 * The header's "⋯" menu: what a night needs now and then (export, measure again, sync, scan, delete),
 * kept out of the row so the buttons that are left are the ones used on every visit.
 *
 * A portal for the same reason as the Select menu beside it: an absolutely positioned copy is painted
 * under the table's sticky header.
 */
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';

export interface FrameMoreItem {
  id: string;
  label: string;
  icon?: ComponentType<{ className?: string }>;
  /** Shown as the tooltip, for an item whose label needs a reason (offline, busy). */
  title?: string;
  disabled?: boolean;
  /** Destructive: drawn in red, after a divider. */
  danger?: boolean;
  onSelect: () => void;
}

const MENU_WIDTH = 240;

export function FrameMoreMenu({ items }: { items: FrameMoreItem[] }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top?: number; bottom?: number; right: number; maxHeight: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const show = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const right = Math.max(8, window.innerWidth - rect.right);
    const below = window.innerHeight - rect.bottom - 16;
    const above = rect.top - 16;
    setPosition(below >= 240 || below >= above
      ? { top: rect.bottom + 6, right, maxHeight: below }
      : { bottom: window.innerHeight - rect.top + 6, right, maxHeight: above });
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node) || buttonRef.current?.contains(e.target as Node)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      buttonRef.current?.focus();
    };
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      close();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  if (items.length === 0) return null;

  const item = (danger: boolean) => `flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
    danger
      ? isDark ? 'text-red-300 hover:bg-red-500/15 focus-visible:bg-red-500/15' : 'text-red-700 hover:bg-red-50 focus-visible:bg-red-50'
      : isDark ? 'text-slate-200 hover:bg-slate-800 focus-visible:bg-slate-800' : 'text-slate-700 hover:bg-slate-100 focus-visible:bg-slate-100'
  }`;
  const plain = items.filter(i => !i.danger);
  const danger = items.filter(i => i.danger);
  const render = (i: FrameMoreItem) => {
    const Icon = i.icon;
    return (
      <button
        key={i.id}
        role="menuitem"
        type="button"
        title={i.title}
        disabled={i.disabled}
        className={item(!!i.danger)}
        onClick={() => {
          setOpen(false);
          buttonRef.current?.focus();
          i.onSelect();
        }}
      >
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
        {i.label}
      </button>
    );
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? setOpen(false) : show())}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('observationDetail.frameReview.more')}
        title={t('observationDetail.frameReview.more')}
        className={`flex h-[1.875rem] w-[1.875rem] items-center justify-center rounded-lg border transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
          isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
        }`}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && position && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={t('observationDetail.frameReview.more')}
          style={{ top: position.top, bottom: position.bottom, right: position.right, width: MENU_WIDTH, maxHeight: position.maxHeight }}
          className={`fixed z-[80] overflow-y-auto rounded-xl border py-1 shadow-xl ${
            isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
          }`}
        >
          {plain.map(render)}
          {danger.length > 0 && plain.length > 0 && (
            <div className={`my-1 border-t ${isDark ? 'border-slate-800' : 'border-slate-200'}`} />
          )}
          {danger.map(render)}
        </div>,
        document.body,
      )}
    </>
  );
}
