/**
 * The Targets panel's "View" control: how the list is ordered and trimmed, as opposed to the type pills, which pick
 * what is listed. Holds the sort order and the two list toggles so they are one button instead of a dropdown and a
 * second row of pills. A dot on the button says something here is off its default.
 */
import { useRef, useState } from 'react';
import { Tip } from '../ui/Tip';
import { Check, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useClickOutside } from '../../hooks/useClickOutside';
import { usePopupKeys } from '../../hooks/usePopupKeys';

export type TargetOrder = 'best' | 'conditions';
const DEFAULT_ORDER: TargetOrder = 'best';
/** Which targets to list, apart from their type. */
export type TargetScope = 'all' | 'wishlist' | 'notImaged';
const DEFAULT_SCOPE: TargetScope = 'all';

interface LibraryViewMenuProps {
  order: TargetOrder;
  onOrderChange: (next: TargetOrder) => void;
  hideBlocked: boolean;
  onHideBlockedChange: (next: boolean) => void;
  varied: boolean;
  onVariedChange: (next: boolean) => void;
  scope: TargetScope;
  onScopeChange: (next: TargetScope) => void;
  isDark: boolean;
}

export function LibraryViewMenu({
  order, onOrderChange, hideBlocked, onHideBlockedChange, varied, onVariedChange, scope, onScopeChange, isDark,
}: LibraryViewMenuProps) {
  const { t } = useTranslation('planner');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  useClickOutside(wrapRef, () => setOpen(false), { enabled: open, closeOnEscape: true });
  const onMenuKeyDown = usePopupKeys({ open, containerRef: menuRef, triggerRef, onClose: () => setOpen(false) });

  const customized = order !== DEFAULT_ORDER || hideBlocked || varied || scope !== DEFAULT_SCOPE;
  const reset = () => {
    onOrderChange(DEFAULT_ORDER);
    onScopeChange(DEFAULT_SCOPE);
    onHideBlockedChange(false);
    onVariedChange(false);
  };
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const hover = isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100';
  const rowText = (label: string, hint?: string) => (
    <span className="min-w-0 flex-1">
      <span className={`block text-xs ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{label}</span>
      {hint && <span className={`block text-[0.6875rem] leading-snug ${muted}`}>{hint}</span>}
    </span>
  );

  /** One of a pick-one group: a fill and a trailing check on the chosen row. */
  const choiceRow = (selected: boolean, onPick: () => void, label: string, hint?: string) => (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      onClick={onPick}
      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
        selected ? (isDark ? 'bg-slate-800' : 'bg-slate-100') : hover
      }`}
    >
      {rowText(label, hint)}
      {selected && <Check aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 ${isDark ? 'text-slate-100' : 'text-slate-900'}`} />}
    </button>
  );

  /** An on/off option: drawn like ui/Checkbox, but a menu item, so the menu's arrow keys reach it. */
  const toggleRow = (checked: boolean, onChange: (next: boolean) => void, label: string, hint: string) => (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition ${hover}`}
    >
      {/* eslint-disable-next-line local/no-off-scale-radius -- a 16px checkbox takes 4px corners, as in ui/Checkbox */}
      <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] ring-1 ring-inset ${
        checked ? 'bg-accent-500 ring-transparent' : isDark ? 'ring-slate-600' : 'ring-slate-300'
      }`}>
        {checked && <Check className="h-3 w-3 text-slate-950" strokeWidth={3.5} aria-hidden="true" />}
      </span>
      {rowText(label, hint)}
    </button>
  );

  const heading = (text: string) => (
    <div className={`px-2 pb-0.5 pt-1.5 text-[0.625rem] font-semibold ${muted}`}>{text}</div>
  );

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <Tip text={t('libraryPanel.viewTitle')} describe={false} className="inline-flex h-full">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen(o => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={t('libraryPanel.viewLabel')}
          className={`relative flex h-full items-center rounded-xl border px-3 transition ${
            isDark
              ? 'border-slate-700 bg-slate-800 text-slate-300 hover:text-slate-100'
              : 'border-slate-200 bg-slate-100 text-slate-600 hover:text-slate-900'
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" />
          <span className="ml-1.5 hidden text-xs @min-[26rem]:inline">{t('libraryPanel.viewButton')}</span>
          {customized && <span aria-hidden="true" className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-accent-500" />}
        </button>
      </Tip>
      {open && (
        <div
          ref={menuRef}
          onKeyDown={onMenuKeyDown}
          role="menu"
          aria-label={t('libraryPanel.viewLabel')}
          className={`absolute right-0 top-full z-30 mt-1.5 w-64 rounded-xl border p-1.5 shadow-xl ${
            isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex items-center justify-between">
            {heading(t('libraryPanel.viewShow'))}
            {customized && (
              <button
                type="button"
                role="menuitem"
                onClick={reset}
                className={`mr-1 mt-1 rounded-lg px-1.5 py-0.5 text-[0.6875rem] font-medium transition ${
                  isDark ? 'text-accent-400 hover:bg-slate-800' : 'text-accent-600 hover:bg-slate-100'
                }`}
              >
                {t('libraryPanel.viewReset')}
              </button>
            )}
          </div>
          {choiceRow(scope === 'all', () => onScopeChange('all'), t('libraryPanel.scopeAll'))}
          {choiceRow(scope === 'wishlist', () => onScopeChange('wishlist'), t('libraryPanel.filterWishlist'))}
          {choiceRow(scope === 'notImaged', () => onScopeChange('notImaged'), t('libraryPanel.scopeNotImaged'))}
          {heading(t('libraryPanel.viewSort'))}
          {choiceRow(order === 'best', () => onOrderChange('best'), t('libraryPanel.orderBest'), t('libraryPanel.orderBestTitle'))}
          {choiceRow(order === 'conditions', () => onOrderChange('conditions'), t('libraryPanel.orderConditions'), t('libraryPanel.orderConditionsTitle'))}
          {heading(t('libraryPanel.viewList'))}
          {toggleRow(hideBlocked, onHideBlockedChange, t('libraryPanel.hideBlocked'), t('libraryPanel.hideBlockedTitle'))}
          {toggleRow(varied, onVariedChange, t('libraryPanel.variedMix'), t('libraryPanel.variedMixTitle'))}
        </div>
      )}
    </div>
  );
}
