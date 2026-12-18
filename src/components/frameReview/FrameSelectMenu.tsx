/**
 * The header's "Select" menu: the shortcuts that build a selection, and nothing else.
 *
 * Keeping these here, instead of in the bar under the list, is what makes the bar read as one
 * thing: the menu picks rows, the bar acts on them. Before this the list had eight buttons in one
 * row of equal weight, and the two that selected looked exactly like the five that decided.
 *
 * The menu is a portal, like the row peek and the row menu beside it, because it has to escape the
 * card it sits in: an absolutely positioned copy was painted under the table's sticky header.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { CheckSquare } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { FLAG_ICONS, FLAG_ORDER } from '../../lib/frameReview/verdict';
import { FRAME_FILTERS, type FrameFilter } from '../../lib/frameReview/logic';
import type { FrameFlag } from '../../lib/api/frameAnalysis';
import { usePopupKeys } from '../../hooks/usePopupKeys';

interface Props {
  /** How many rows each shortcut would select, so the menu also says where the work is. */
  counts: Record<FrameFilter, number>;
  flagPaths: Record<FrameFlag, string[]>;
  /** Rows currently on screen, which is what "all shown" means. */
  shownCount: number;
  selectedCount: number;
  /** The filters the list offers; a night that is not graded has no grade shortcuts. */
  filters?: readonly FrameFilter[];
  onSelectFilter: (filter: FrameFilter) => void;
  onSelectAllShown: () => void;
  onSelectFlag: (flag: FrameFlag) => void;
  onClear: () => void;
}

const MENU_WIDTH = 228;

export function FrameSelectMenu({
  counts, flagPaths, shownCount, selectedCount, filters = FRAME_FILTERS, onSelectFilter, onSelectAllShown, onSelectFlag, onClear,
}: Props) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  // The menu opens downwards unless the button sits low on the screen, and it is capped at the
  // room it has, so a long flag list scrolls instead of running off the bottom.
  const [position, setPosition] = useState<{ top?: number; bottom?: number; right: number; maxHeight: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const onMenuKeyDown = usePopupKeys({ open, containerRef: menuRef, triggerRef: buttonRef, onClose: () => setOpen(false) });

  const show = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const right = Math.max(8, window.innerWidth - rect.right);
    const below = window.innerHeight - rect.bottom - 16;
    const above = rect.top - 16;
    setPosition(below >= 280 || below >= above
      ? { top: rect.bottom + 6, right, maxHeight: below }
      : { bottom: window.innerHeight - rect.top + 6, right, maxHeight: above });
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    // Named, not `close`: a bare `close` here is `window.close`.
    const closeMenu = () => setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node) || buttonRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    // A capture-phase scroll listener also sees the menu's own list scrolling, which would close it
    // on the first wheel tick. Only a scroll outside the menu dismisses it.
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', closeMenu);
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', closeMenu);
    };
  }, [open]);

  const item = `flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition focus:outline-none focus-visible:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 ${
    isDark ? 'text-slate-200 hover:bg-slate-800' : 'text-slate-700 hover:bg-slate-100'
  }`;
  const count = `ml-auto tabular-nums ${isDark ? 'text-slate-500' : 'text-slate-400'}`;
  const flags = FLAG_ORDER.filter(flag => flagPaths[flag].length > 0);
  const pick = (run: () => void) => {
    run();
    setOpen(false);
    // The menu unmounts under the focus, so put it back where the person was.
    buttonRef.current?.focus();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? setOpen(false) : show())}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
          selectedCount > 0
            ? isDark ? 'border-accent-500/40 text-accent-300' : 'border-accent-400 text-accent-700'
            : isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
        }`}
      >
        <CheckSquare className="h-3.5 w-3.5" />
        {t('observationDetail.frameReview.select.label')}
      </button>
      {open && position && createPortal(
        <div
          ref={menuRef}
          onKeyDown={onMenuKeyDown}
          role="menu"
          aria-label={t('observationDetail.frameReview.select.label')}
          style={{ top: position.top, bottom: position.bottom, right: position.right, width: MENU_WIDTH, maxHeight: position.maxHeight }}
          className={`fixed z-[80] overflow-y-auto rounded-xl border py-1 shadow-xl ${
            isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
          }`}
        >
          <button role="menuitem" type="button" className={item} onClick={() => pick(onSelectAllShown)}>
            {t('observationDetail.frameReview.select.allShown')}
            <span className={count}>{shownCount}</span>
          </button>
          {filters.filter(f => f !== 'all').map(f => (
            <button key={f} role="menuitem" type="button" className={item} disabled={counts[f] === 0} onClick={() => pick(() => onSelectFilter(f))}>
              {t(`observationDetail.frameReview.filter.${f}`)}
              <span className={count}>{counts[f]}</span>
            </button>
          ))}
          {flags.length > 0 && (
            <>
              <div className={`my-1 border-t ${isDark ? 'border-slate-800' : 'border-slate-200'}`} />
              <p className={`px-3 py-1 text-[0.625rem] uppercase tracking-wide ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                {t('observationDetail.frameReview.select.byFlag')}
              </p>
              {flags.map(flag => {
                const Icon = FLAG_ICONS[flag];
                return (
                  <button key={flag} role="menuitem" type="button" className={item} onClick={() => pick(() => onSelectFlag(flag))}>
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {t(`observationDetail.frameAnalysisModal.flags.${flag}`)}
                    <span className={count}>{flagPaths[flag].length}</span>
                  </button>
                );
              })}
            </>
          )}
          <div className={`my-1 border-t ${isDark ? 'border-slate-800' : 'border-slate-200'}`} />
          <button role="menuitem" type="button" className={item} disabled={selectedCount === 0} onClick={() => pick(onClear)}>
            {t('observationDetail.frameReview.select.none')}
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}
