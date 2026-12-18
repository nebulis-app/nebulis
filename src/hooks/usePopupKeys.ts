import { useEffect, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';

/**
 * Shared keyboard behavior for the app's role="menu" popovers and role="listbox" pickers.
 * Opening moves focus to the selected item (or the first one). Arrow keys, Home and End move
 * between enabled items, Escape closes and returns focus to the trigger. Tab is left to the
 * browser so a menu never traps focus.
 */
const ITEM_SELECTOR = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"]';
const INTERACTIVE = 'button, a[href], input, [tabindex]';

function isDisabled(el: HTMLElement): boolean {
  return (el as HTMLButtonElement).disabled === true
    || el.getAttribute('aria-disabled') === 'true'
    || el.getAttribute('data-disabled') === 'true';
}

function popupItems(container: HTMLElement | null, selector: string): HTMLElement[] {
  if (!container) return [];
  const out: HTMLElement[] = [];
  for (const node of Array.from(container.querySelectorAll<HTMLElement>(selector))) {
    const target = node.matches(INTERACTIVE) ? node : node.querySelector<HTMLElement>(INTERACTIVE) ?? node;
    if (!isDisabled(target) && !out.includes(target)) out.push(target);
  }
  return out;
}

export function usePopupKeys({
  open,
  containerRef,
  triggerRef,
  onClose,
  focusOnOpen = true,
  selector = ITEM_SELECTOR,
}: {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  triggerRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Leave false for combobox popups where the input keeps focus and the caller moves the active option. */
  focusOnOpen?: boolean;
  selector?: string;
}) {
  useEffect(() => {
    if (!open || !focusOnOpen) return;
    const items = popupItems(containerRef.current, selector);
    const initial = items.find(el => el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true') ?? items[0];
    initial?.focus({ preventScroll: true });
  }, [open, focusOnOpen, selector, containerRef]);

  return (event: ReactKeyboardEvent) => {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      triggerRef?.current?.focus();
      return;
    }
    const items = popupItems(containerRef.current, selector);
    if (items.length === 0) return;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const at = active ? items.findIndex(el => el === active || el.contains(active)) : -1;
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % items.length;
    else if (event.key === 'ArrowUp') next = at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus();
  };
}
