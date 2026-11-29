/* eslint-disable local/no-off-scale-radius -- 4px inner swatch inside a chip */
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Filter } from 'lucide-react';
import { useClickOutside } from '../../hooks/useClickOutside';
import { inkOnFill } from '../../lib/utils';
import type { CatalogMeta } from '../../lib/catalogMeta';

interface Props {
  isDark: boolean;
  /** Every catalog the filter can switch on or off. */
  catalogs: CatalogMeta[];
  /** Catalogs currently hidden by the user. */
  hidden: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onShowAll: () => void;
  /** Checkbox fill: the theme's bright accent (burnt amber in the light theme). */
  accent: string;
}

/**
 * "Show catalogs" filter for the hub header: one checkbox per program, plus
 * Show all. The selected count is on the trigger so the grid's narrowing is
 * explained even while the menu is closed.
 */
export function CatalogFilterMenu({ isDark, catalogs, hidden, onToggle, onShowAll, accent }: Props) {
  const { t } = useTranslation('catalogs');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useClickOutside(rootRef, () => setOpen(false), { enabled: open, closeOnEscape: true });

  const selected = catalogs.length - hidden.size;
  const single = selected === 1 ? catalogs.find(c => !hidden.has(c.id)) : undefined;
  const label =
    hidden.size === 0
      ? t('catalogsHero.filterAll')
      : single
        ? t(single.labelKey)
        : t('catalogsHero.filterCount', { selected, total: catalogs.length });

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`${t('catalogsHero.filterLabel')}: ${label}`}
        title={t('catalogsHero.filterLabel')}
        onClick={() => setOpen(v => !v)}
        className={`inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium ring-1 ring-inset transition-colors ${
          isDark
            ? 'bg-slate-900/70 text-slate-200 ring-slate-700/60 hover:bg-slate-800'
            : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-100'
        }`}
      >
        <Filter className="h-4 w-4 shrink-0" aria-hidden />
        <span className="hidden max-w-[10rem] truncate sm:inline">{label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''} ${isDark ? 'text-slate-500' : 'text-slate-400'}`}
          aria-hidden
        />
      </button>

      {open && (
        <div
          role="group"
          aria-label={t('catalogsHero.filterLabel')}
          className={`absolute right-0 top-full z-30 mt-2 w-64 max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl border py-1 shadow-xl ${
            isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
          }`}
        >
          <p className={`px-3 pt-1.5 pb-1 text-[0.6875rem] font-semibold ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('catalogsHero.filterLabel')}
          </p>
          {catalogs.map(c => {
            const on = !hidden.has(c.id);
            return (
              <label
                key={c.id}
                className={`flex cursor-pointer items-center gap-2.5 px-3 py-2 text-[0.8125rem] ${
                  isDark ? 'text-slate-200 hover:bg-slate-800' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <input type="checkbox" checked={on} onChange={() => onToggle(c.id)} className="peer sr-only" />
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] ring-1 ring-inset peer-focus-visible:ring-2 ${
                    isDark
                      ? 'ring-slate-600 peer-focus-visible:ring-slate-300'
                      : 'ring-slate-300 peer-focus-visible:ring-slate-600'
                  }`}
                  style={on ? { background: accent } : undefined}
                >
                  {on && <Check className="h-3 w-3" strokeWidth={3.5} style={{ color: inkOnFill(accent) }} />}
                </span>
                {t(c.labelKey)}
              </label>
            );
          })}
          {hidden.size > 0 && (
            <button
              type="button"
              onClick={onShowAll}
              className={`w-full border-t px-3 py-2 text-left text-[0.75rem] font-medium ${
                isDark
                  ? 'border-slate-800 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  : 'border-slate-100 text-slate-500 hover:bg-slate-50 hover:text-slate-800'
              }`}
            >
              {t('catalogsHero.filterShowAll')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
