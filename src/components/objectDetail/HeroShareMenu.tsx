import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Tip } from '../ui/Tip';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Share2, type LucideIcon } from 'lucide-react';
import { useClickOutside } from '../../hooks/useClickOutside';

export interface ShareMenuItem {
  id: string;
  icon: LucideIcon;
  label: string;
  title: string;
  onSelect: () => void;
  /** Why this cannot be done right now. The item stays listed with the reason under it, and does nothing when pressed. */
  unavailable?: string;
}

/** The object hero's ways out of the app: a link, a print, a book. A new kind of output is a new item here. */
export function HeroShareMenu({ items, iconOnly = false }: {
  items: ShareMenuItem[];
  /** Leaves the word out when the row has no room for it; the button keeps its name for a screen reader. */
  iconOnly?: boolean;
}) {
  const { t } = useTranslation('library');
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useClickOutside([wrapRef, menuRef], () => setOpen(false), { enabled: open });

  // The menu is at the end of <body>, so without this a keyboard user would never reach it.
  const shown = open && menuPos !== null;
  useEffect(() => {
    if (shown) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [shown]);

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
      closeAndFocus();
      return;
    }
    const menuItems = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const at = menuItems.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? menuItems.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    menuItems[(next + menuItems.length) % menuItems.length]?.focus();
  }

  // Portaled to <body> like the ⋯ menu beside it: the hero panel clips its own overflow.
  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      setMenuPos({ top: rect.bottom + 8, right: window.innerWidth - rect.right });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div ref={wrapRef} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={iconOnly ? t('sharing.share') : undefined}
        className="inline-flex h-10 items-center gap-2 rounded-xl bg-white/[0.07] px-3 text-[0.8125rem] font-medium
          text-white/90 ring-1 ring-inset ring-white/15 transition-colors hover:bg-white/15
          hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
      >
        <Share2 className="h-4 w-4" aria-hidden="true" />
        {!iconOnly && t('sharing.share')}
        <ChevronDown className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
      </button>
      {open && menuPos && createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={t('sharing.share')}
          style={{ position: 'fixed', top: menuPos.top, right: menuPos.right }}
          className="z-20 min-w-48 rounded-xl border border-slate-700 bg-slate-900 py-1 shadow-2xl"
        >
          {items.map(item => (
            <Tip key={item.id} text={item.title} describe={false} className="block w-full">
            <button
              type="button"
              role="menuitem"
              aria-disabled={item.unavailable ? true : undefined}
              onClick={() => { if (item.unavailable) return; closeAndFocus(); item.onSelect(); }}
              className={`flex w-full items-center gap-2.5 whitespace-nowrap px-3.5 py-2 text-left text-[0.8125rem] transition focus-visible:bg-slate-800 focus-visible:outline-none ${item.unavailable ? 'cursor-default text-slate-400' : 'text-slate-200 hover:bg-slate-800'}`}
            >
              <item.icon className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span>
                {item.label}
                {item.unavailable && <span className="block max-w-56 whitespace-normal text-xs text-slate-400">{item.unavailable}</span>}
              </span>
            </button>
            </Tip>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
