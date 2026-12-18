import { Tip } from '../ui/Tip';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

export interface LightboxMenuItem {
  key: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  /** Destructive: red, and set apart from the items above it. */
  danger?: boolean;
}

interface Props {
  items: LightboxMenuItem[];
  /** Accessible name of the trigger. */
  label: string;
  /** Tooltip of the trigger, when it differs from the name. */
  title?: string;
  trigger: ReactNode;
  triggerClassName: string;
  /** Opens above the trigger (a control at the foot of the stage) instead of below it. */
  up?: boolean;
  /** The popover's edge lines up with the trigger's right edge instead of its left. */
  alignRight?: boolean;
}

/**
 * A small popover menu for the viewer's chrome.
 *
 * Escape and the arrow keys are handled here and stopped, because the viewer has window-level
 * shortcuts of its own: without that Escape would close the whole viewer instead of the menu, and
 * the left and right arrows would page to another picture behind it.
 */
export function LightboxMenu({ items, label, title, trigger, triggerClassName, up, alignRight }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const nodes = [...(rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
      if (nodes.length === 0) return;
      const at = nodes.indexOf(document.activeElement as HTMLElement);
      const next = e.key === 'ArrowDown' ? (at + 1) % nodes.length : (at - 1 + nodes.length) % nodes.length;
      nodes[next]?.focus();
      return;
    }
    // Paging and the other viewer shortcuts stay out of the way while a menu is open.
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') e.stopPropagation();
  };

  return (
    <div ref={rootRef} className="relative" onKeyDown={onKeyDown}>
      <Tip text={title ?? label} describe={false} className="inline-flex">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen(o => !o)}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          className={triggerClassName}
        >
          {trigger}
        </button>
      </Tip>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          className={`on-photo absolute z-40 min-w-[12.5rem] overflow-hidden rounded-2xl bg-slate-950/95 p-1.5 shadow-2xl
            ring-1 ring-inset ring-white/12 backdrop-blur-xl ${up ? 'bottom-full mb-2' : 'top-full mt-2'} ${alignRight ? 'right-0' : 'left-0'}`}
        >
          {items.map(item => (
            <div key={item.key}>
              {item.danger && <div role="separator" className="mx-2 my-1 h-px bg-white/10" />}
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => { setOpen(false); item.onSelect(); }}
                className={`flex h-10 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-[0.8125rem] outline-none transition
                  focus-visible:bg-white/10 disabled:pointer-events-none disabled:opacity-30 ${
                  item.danger ? 'text-red-400 hover:bg-red-500/15 focus-visible:bg-red-500/15' : 'text-white/80 hover:bg-white/10 hover:text-white'
                }`}
              >
                {item.icon && <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center">{item.icon}</span>}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
