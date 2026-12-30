import { Suspense, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Tip } from './ui/Tip';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { MapPin, ChevronDown, Check, Settings2, Plus } from 'lucide-react';
import { useClickOutside } from '../hooks/useClickOutside';
import type { ObservingSite } from '../lib/api/sites';
import { navPillClass, navPillPressableClass } from './ui/navPillClass';
import { usePopupKeys } from '../hooks/usePopupKeys';
import { lazyRoute } from '../lib/chunkReload';

/** Where the portaled menu sits. Exactly one of `top` (drop down) and `bottom`
 *  (flip up) is set; `maxHeight` is the space left on that side of the trigger. */
type MenuPlacement = { top?: number; bottom?: number; left: number; maxHeight: number };

const MENU_GAP = 4;
/** Keeps the menu clear of the viewport edge on whichever side it opens. */
const MENU_VIEWPORT_MARGIN = 8;
/** The menu's width before it mounts (`w-60`); once it has, its own width is measured. */
const MENU_WIDTH = 240;
/** Narrowest usable menu when the window itself is very short. */
const MENU_MIN_HEIGHT = 96;

function samePlacement(a: MenuPlacement, b: MenuPlacement) {
  return `${a.top ?? ''}|${a.bottom ?? ''}|${a.left}|${a.maxHeight}` ===
    `${b.top ?? ''}|${b.bottom ?? ''}|${b.left}|${b.maxHeight}`;
}

// The manager pulls in the Leaflet site map. Loading it only when the menu is
// used keeps the map out of the app shell's initial bundle (and out of the
// node-side tests that import Layout for its route table).
const SiteManagerModal = lazyRoute(() =>
  import('./SiteManagerModal').then(m => ({ default: m.SiteManagerModal })),
);

/**
 * The location pill used by the app header, Planner, Forecast and the object
 * page's tonight panel.
 *
 * Always renders as an interactive button, even with a single site — a
 * plain-text label with no chevron gave no hint that multiple sites were
 * possible at all, so nobody discovered the feature. Opening it shows the
 * current site(s) for a quick switch, "Add location" straight into the editor,
 * and "Manage locations..." for the full manager (add/edit/delete/set-default/
 * set-visible-sky) right here without a detour through Settings.
 */
export function SitePicker({
  isDark,
  accentText,
  sites,
  currentSite,
  fallbackLabel,
  onSelect,
  isSwitching,
  onDarkPanel = false,
  compact = false,
  inTopBar = false,
}: {
  isDark: boolean;
  accentText: string;
  sites: ObservingSite[];
  currentSite: ObservingSite | null;
  /** Shown when there is no named site to display (e.g. coordinates only). */
  fallbackLabel: string;
  onSelect: (siteId: string) => void;
  isSwitching?: boolean;
  /** The pill sits on a banner that is written for a dark panel (the light theme mirrors its colors), so it takes the dark styling. The menu is not part of the banner and follows the theme. */
  onDarkPanel?: boolean;
  /** Icon only, for the phone header where the site name will not fit. The
   *  menu is unchanged. */
  compact?: boolean;
  /** The app header's quiet style: no outline or fill until hovered or open. */
  inTopBar?: boolean;
}) {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  const [showManager, setShowManager] = useState(false);
  /** Opens the manager with the create form already up, so "Add location"
   *  does not land on a list you still have to find the button in. */
  const [managerAdding, setManagerAdding] = useState(false);
  const [menuPos, setMenuPos] = useState<MenuPlacement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLUListElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  useClickOutside([wrapRef, menuRef], () => setOpen(false), { closeOnEscape: true });
  const onMenuKeyDown = usePopupKeys({ open, containerRef: menuRef, triggerRef, onClose: () => setOpen(false) });

  // The menu is portaled to <body> (see below) so it can escape a banner
  // panel's `overflow-hidden`, which otherwise clips it whenever the list is
  // taller than the remaining space. Portaling means it's no longer
  // positioned by the wrapper's `relative`, so track the trigger's viewport
  // rect ourselves and keep it in sync while open.
  const positionMenu = useCallback(() => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Right-aligned with the trigger, but never past either edge: on a phone the pill can sit closer to the left edge
    // than the menu is wide, and the menu ran off screen. Placed by `left`, against the page's own width: `right` and
    // window.innerWidth both count the scrollbar gutter that `html { scrollbar-gutter: stable }` keeps (about 10px),
    // which a fixed element's right edge does not reach.
    const width = menuRef.current?.offsetWidth ?? MENU_WIDTH;
    const pageWidth = document.documentElement.getBoundingClientRect().width || window.innerWidth;
    const left = Math.max(MENU_VIEWPORT_MARGIN, Math.min(rect.right - width, pageWidth - width - MENU_VIEWPORT_MARGIN));
    const spaceBelow = window.innerHeight - rect.bottom - MENU_GAP - MENU_VIEWPORT_MARGIN;
    const spaceAbove = rect.top - MENU_GAP - MENU_VIEWPORT_MARGIN;
    // scrollHeight is the list's natural height — the max-height cap we apply
    // does not shrink it, so this measures what the menu wants to be.
    const naturalHeight = menuRef.current?.scrollHeight ?? 0;
    // Drop down by default. Flip above only when the list will not fit below
    // and there is more room up there, so a short window scrolls instead of
    // rendering an off-screen menu.
    const openAbove = naturalHeight > spaceBelow && spaceAbove > spaceBelow;
    const next: MenuPlacement = openAbove
      ? { bottom: window.innerHeight - rect.top + MENU_GAP, left, maxHeight: Math.max(MENU_MIN_HEIGHT, spaceAbove) }
      : { top: rect.bottom + MENU_GAP, left, maxHeight: Math.max(MENU_MIN_HEIGHT, spaceBelow) };
    setMenuPos(prev => (prev && samePlacement(prev, next) ? prev : next));
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    positionMenu();
    window.addEventListener('resize', positionMenu);
    window.addEventListener('scroll', positionMenu, true);
    return () => {
      window.removeEventListener('resize', positionMenu);
      window.removeEventListener('scroll', positionMenu, true);
    };
  }, [open, positionMenu]);

  // The first pass above runs before the portal exists, so it cannot know the
  // list's height. Re-place once the menu has mounted: a list too tall for the
  // space below moves above the trigger instead of growing a scrollbar.
  const menuPlaced = menuPos !== null;
  useLayoutEffect(() => {
    if (open && menuPlaced) positionMenu();
  }, [open, menuPlaced, positionMenu]);

  const label = currentSite?.name || fallbackLabel;

  return (
    <div className="relative" ref={wrapRef}>
      <Tip
        text={sites.length > 1 ? t('sitePicker.switchSite') : t('sitePicker.manageSites')}
        describe={false}
        className="inline-flex"
      >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(o => !o)}
        disabled={isSwitching}
        aria-label={`${sites.length > 1 ? t('sitePicker.switchSite') : t('sitePicker.manageSites')}: ${label}`}
        // In the top bar it is as quiet as the nav links. Inside a page it keeps an outline and a fill: without them it
        // reads as plain status text rather than something you can click.
        className={`flex items-center gap-1.5 ${
          inTopBar
            ? `${navPillClass(isDark)} ${navPillPressableClass(isDark, open)}`
            : `h-9 rounded-xl border text-sm font-medium transition disabled:opacity-50 ${
                isDark || onDarkPanel
                  ? 'bg-slate-800/60 border-slate-700 text-slate-200 hover:bg-slate-800 hover:border-slate-600'
                  : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200/70 hover:border-slate-300'
              }`
        } ${compact ? 'w-9 justify-center p-0' : 'px-2.5'}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <MapPin className={`w-4 h-4 shrink-0 ${accentText}`} />
        {compact ? (
          <span className="sr-only">{label}</span>
        ) : (
          <>
            <span className="max-w-[9rem] truncate font-medium">{label}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''} ${isDark || onDarkPanel ? 'text-slate-400' : 'text-slate-500'}`}
            />
          </>
        )}
      </button>
      </Tip>
      {open && menuPos && createPortal(
        <ul
          ref={menuRef}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          style={{
            position: 'fixed',
            top: menuPos.top,
            bottom: menuPos.bottom,
            left: menuPos.left,
            // Sized to the viewport space on the side it opens, so a list that
            // fits needs no scrollbar at all — no fixed cap to cut it short.
            maxHeight: menuPos.maxHeight,
          }}
          className={`z-[60] w-60 max-w-[calc(100vw-1rem)] overflow-auto rounded-xl border shadow-lg py-1 ${
            isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'
          }`}
        >
          {sites.length > 1 && (
            <li role="presentation" className={`px-3 pt-1.5 pb-1 text-[0.6875rem] font-semibold ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              {t('sitePicker.observingSites')}
            </li>
          )}
          {sites.map(site => (
            <li key={site.id} role="presentation">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={site.id === currentSite?.id}
                onClick={() => { onSelect(site.id); setOpen(false); }}
                className={`w-full text-left px-3 py-2 flex items-center gap-2 text-sm transition-colors ${
                  site.id === currentSite?.id
                    ? isDark ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-900'
                    : isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="min-w-0 flex-1 truncate" title={site.name}>
                  {site.name}
                </span>
                {site.id === currentSite?.id && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
              </button>
            </li>
          ))}
          <li role="separator" className={`my-1 border-t ${isDark ? 'border-slate-800' : 'border-slate-200'}`} />
          <li role="presentation">
            <button
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); setManagerAdding(true); setShowManager(true); }}
              className={`w-full text-left px-3 py-2 flex items-center gap-2 text-sm transition-colors ${
                isDark ? 'text-teal-400 hover:bg-slate-800' : 'text-teal-600 hover:bg-slate-50'
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              {t('sitePicker.addLocation')}
            </button>
          </li>
          <li role="presentation">
            <button
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); setManagerAdding(false); setShowManager(true); }}
              className={`w-full text-left px-3 py-2 flex items-center gap-2 text-sm transition-colors ${
                isDark ? 'text-teal-400 hover:bg-slate-800' : 'text-teal-600 hover:bg-slate-50'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5 shrink-0" />
              {t('sitePicker.manageLocations')}
            </button>
          </li>
        </ul>,
        document.body,
      )}
      {showManager && (
        <Suspense fallback={null}>
          <SiteManagerModal
            isDark={isDark}
            startAdding={managerAdding}
            onClose={() => { setShowManager(false); setManagerAdding(false); }}
          />
        </Suspense>
      )}
    </div>
  );
}
