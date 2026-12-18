/**
 * The wishlist's View control: how the list is laid out and in what order. One button holds both, so the toolbar has
 * no separate Sort button next to it (design reference, "Filters and Sort buttons"). Neither choice narrows the list,
 * so it never turns amber.
 */
import { useRef, useState } from 'react';
import { Check, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useClickOutside } from '../../hooks/useClickOutside';
import { POPOVER, TOOLBAR_BTN, popoverSurface } from '../filters/toolbarStyles';
import { toolbarIdle } from '../filters/selection';
import { usePopupKeys } from '../../hooks/usePopupKeys';

export type WishlistLayout = 'grid' | 'list';

interface Props<T extends string> {
  isDark: boolean;
  layout: WishlistLayout;
  onLayoutChange: (next: WishlistLayout) => void;
  sort: T;
  sortOptions: ReadonlyArray<{ value: T; label: string }>;
  onSortChange: (next: T) => void;
  className?: string;
}

export function WishlistViewMenu<T extends string>({
  isDark, layout, onLayoutChange, sort, sortOptions, onSortChange, className = '',
}: Props<T>) {
  const { t } = useTranslation('planner');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useClickOutside(rootRef, () => setOpen(false), { enabled: open, closeOnEscape: true });
  const onMenuKeyDown = usePopupKeys({ open, containerRef: menuRef, triggerRef, onClose: () => setOpen(false) });

  const heading = `px-4 pb-1 pt-3 text-[0.6875rem] font-semibold uppercase tracking-wider text-slate-500`;
  const row = (selected: boolean) => `flex w-full items-center justify-between px-4 py-2.5 text-left text-sm transition-colors ${
    selected
      ? isDark ? 'bg-slate-800 text-white' : 'bg-slate-50 text-slate-900'
      : isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-50'
  }`;
  const layouts: ReadonlyArray<{ value: WishlistLayout; label: string }> = [
    { value: 'grid', label: t('wishlistPanel.layoutGrid') },
    { value: 'list', label: t('wishlistPanel.layoutList') },
  ];

  return (
    <div ref={rootRef} className={`relative shrink-0 ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('wishlistPanel.viewLabel')}
        className={`${TOOLBAR_BTN} h-10 ${toolbarIdle(isDark)}`}
      >
        <SlidersHorizontal className="h-4 w-4" aria-hidden />
        <span className="sr-only sm:not-sr-only">{t('wishlistPanel.viewButton')}</span>
      </button>
      {open && (
        <div ref={menuRef} onKeyDown={onMenuKeyDown} role="menu" aria-label={t('wishlistPanel.viewLabel')} className={`${POPOVER} w-52 overflow-hidden pb-1 ${popoverSurface(isDark)}`}>
          <div className={heading}>{t('wishlistPanel.layoutHeading')}</div>
          {layouts.map(option => (
            <button
              key={option.value}
              type="button"
              role="menuitemradio"
              aria-checked={layout === option.value}
              onClick={() => onLayoutChange(option.value)}
              className={row(layout === option.value)}
            >
              {option.label}
              {layout === option.value && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            </button>
          ))}
          <div className={heading}>{t('wishlistPanel.sortHeading')}</div>
          {sortOptions.map(option => (
            <button
              key={option.value}
              type="button"
              role="menuitemradio"
              aria-checked={sort === option.value}
              onClick={() => onSortChange(option.value)}
              className={row(sort === option.value)}
            >
              {option.label}
              {sort === option.value && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
