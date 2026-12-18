import { Tip } from '../ui/Tip';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, MoreHorizontal } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useClickOutside } from '../../hooks/useClickOutside';
import { buttonClass } from '../ui/buttonClass';
import { popoverSurface } from '../filters/toolbarStyles';

export interface AlbumMenuItem {
  label: string;
  icon: ReactNode;
  onSelect?: () => void;
  /** A download: the item is a link to this address. */
  href?: string;
  danger?: boolean;
  /** A line above the item, between it and a different kind of action. */
  separated?: boolean;
}

/** Other actions for an album: opens upward inside a card (which clips what leaves it), or downward in a page header. */
export function AlbumMenu({ label, items, placement = 'up', trigger: face }: {
  label: string;
  items: AlbumMenuItem[];
  placement?: 'up' | 'down';
  /** A button with words on it. Without one the trigger is the icon-only "…". */
  trigger?: { text: string; icon: ReactNode; className: string };
}) {
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useClickOutside(root, () => setOpen(false), { enabled: open });

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  const itemClass = (item: AlbumMenuItem) =>
    `flex w-full items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'} ${item.danger ? 'text-red-500' : isDark ? 'text-slate-200' : 'text-slate-700'}`;

  function closeAndFocus() {
    setOpen(false);
    trigger.current?.focus();
  }

  function onKeyDown(e: ReactKeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeAndFocus();
      return;
    }
    if (e.key === 'Tab') {
      // Hand focus back to the trigger first, so the browser's Tab moves on from there.
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    const menuItems = Array.from(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const at = menuItems.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? menuItems.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    menuItems[(next + menuItems.length) % menuItems.length]?.focus();
  }

  return (
    <div ref={root} className="relative" onKeyDown={onKeyDown}>
      <Tip text={face ? undefined : label} describe={false} className="inline-flex">
        <button ref={trigger} type="button" className={face?.className ?? buttonClass('ghost', 'md', isDark, 'w-10 !px-0')} aria-label={face ? undefined : label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>
          {face ? (
            <>{face.icon} {face.text} <ChevronDown className="h-3.5 w-3.5 opacity-70" aria-hidden="true" /></>
          ) : (
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </Tip>
      {open && (
        <ul ref={list} role="menu" aria-label={label} className={`absolute right-0 z-30 min-w-44 rounded-2xl border p-1.5 shadow-lg ${placement === 'up' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} ${popoverSurface(isDark)}`}>
          {items.map(item => (
            <li key={item.label} role="none" className={item.separated ? `mt-1.5 border-t pt-1.5 ${isDark ? 'border-slate-800' : 'border-slate-200'}` : undefined}>
              {item.href ? (
                <a role="menuitem" className={itemClass(item)} href={item.href} download onClick={() => setOpen(false)}>
                  {item.icon} {item.label}
                </a>
              ) : (
                <button type="button" role="menuitem" className={itemClass(item)} onClick={() => { setOpen(false); trigger.current?.focus(); item.onSelect?.(); }}>
                  {item.icon} {item.label}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
