/* eslint-disable local/no-off-scale-radius -- 4px inner swatch of a checkbox row, as in the settings checkboxes */
/**
 * The narrowing controls used now and then (which catalog, not yet imaged,
 * fits my scope), behind one "Filters" button so they do not take rows of the
 * page above the pictures. The button counts what is on, so a narrowed list is
 * explained while the popover is closed.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Filter } from 'lucide-react';
import { useClickOutside } from '../../hooks/useClickOutside';
import { EXPLORE_CATALOG_IDS, type ExploreCatalogId } from '../../lib/api/explore';
import { POPOVER, TOOLBAR_BTN, popoverSurface } from '../filters/toolbarStyles';
import { FilterSection, Pill } from '../filters/toolbarParts';
import { FILTER_ON, toolbarIdle } from '../filters/selection';

interface Props {
  isDark: boolean;
  catalog: ExploreCatalogId | undefined;
  onCatalogChange: (c: ExploreCatalogId | null) => void;
  notImaged: boolean;
  onNotImagedChange: (on: boolean) => void;
  fitsScope: boolean;
  onFitsScopeChange: (on: boolean) => void;
  /** The telescope "Fits my scope" measures against. */
  scopeLabel: string;
}

export function ExploreFilters({
  isDark, catalog, onCatalogChange, notImaged, onNotImagedChange, fitsScope, onFitsScopeChange, scopeLabel,
}: Props) {
  const { t } = useTranslation('catalogs');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useClickOutside(rootRef, close, { enabled: open });

  // Escape hands focus back to the button; a click elsewhere leaves it where the click went.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const activeCount = (catalog ? 1 : 0) + (notImaged ? 1 : 0) + (fitsScope ? 1 : 0);

  const toggle = (label: string, on: boolean, onChange: (next: boolean) => void, hint?: string) => (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`flex min-h-10 w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left text-sm ${
        isDark ? 'text-slate-200 hover:bg-slate-800' : 'text-slate-700 hover:bg-slate-50'
      }`}
    >
      <span
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] ring-1 ring-inset ${
          on ? 'bg-accent-500 ring-transparent' : isDark ? 'ring-slate-600' : 'ring-slate-300'
        }`}
      >
        {on && <Check className="h-3 w-3 text-slate-950" strokeWidth={3.5} />}
      </span>
      <span>
        <span className="block">{label}</span>
        {hint && <span className={`block text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{hint}</span>}
      </span>
    </button>
  );

  return (
    <div ref={rootRef} className="sm:relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className={`${TOOLBAR_BTN} h-10 ${activeCount > 0 ? FILTER_ON : toolbarIdle(isDark)}`}
      >
        <Filter className="h-4 w-4" aria-hidden />
        {t('catalogToolbar.filters')}
        {activeCount > 0 && <span className="min-w-[1.25rem] rounded-full bg-accent-500/25 px-1 text-center text-xs tabular-nums">{activeCount}</span>}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t('catalogToolbar.filters')}
          // Opens leftward, from the button's right edge. On a phone the button is too far from the left edge for that,
          // so the parent (which must be positioned) takes over and the popover lines up with the end of the row.
          className={`${POPOVER} w-72 max-w-[calc(100vw-2rem)] p-3 ${popoverSurface(isDark)}`}
        >
          <div role="group" aria-label={t('explore.filters.catalog')}>
            <FilterSection title={t('explore.filters.catalog')} isDark={isDark}>
              <Pill active={!catalog} isDark={isDark} onClick={() => onCatalogChange(null)}>
                {t('explore.filters.catalogAll')}
              </Pill>
              {EXPLORE_CATALOG_IDS.map(c => (
                <Pill key={c} active={catalog === c} isDark={isDark} onClick={() => onCatalogChange(c)}>
                  {t(`explore.catalogs.${c}`)}
                </Pill>
              ))}
            </FilterSection>
          </div>
          <div className={`mt-3 border-t pt-2 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
            {toggle(t('explore.filters.notImaged'), notImaged, onNotImagedChange)}
            {toggle(t('explore.filters.fitsScope'), fitsScope, onFitsScopeChange, t('explore.filters.fitsScopeHint', { scope: scopeLabel }))}
          </div>
        </div>
      )}
    </div>
  );
}
