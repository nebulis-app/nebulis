/**
 * The row of telescopes at the top of the control center. Each is a link to its own address, so a telescope can be bookmarked and the
 * browser's back button steps between them. The color is the one chosen for the telescope in Settings; the dot fades while it does not answer.
 */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Columns2, Settings } from 'lucide-react';
import { Tip } from '../ui/Tip';
import { useTheme } from '../../hooks/useTheme';
import { nightSafeColor } from '../../lib/nightSafeColor';

export interface SwitcherScope {
  id: string;
  name: string;
  color: string;
  model: string;
  /** Null while the first probe has not come back. */
  online: boolean | null;
}

interface Props {
  isDark: boolean;
  scopes: SwitcherScope[];
  activeId: string;
  /** The current query string, such as "?tab=setup", so the same tab opens for the other telescope. */
  search: string;
  /** Inside the banner, which is dark in every theme: light text and borders whatever the page theme. */
  onDark?: boolean;
  /** Where a telescope's pill goes. Side by side, each pane's pills change only that pane. */
  hrefFor?: (scopeId: string) => string;
  /** The Side by side or Single view link, after the pills. `menu` turns it into a small dropdown. */
  /** `wideOnly` keeps it to very wide windows: the testing link (one telescope shown twice) must never cost the bar a row. */
  pairLink?: { to: string; label: string; wideOnly?: boolean; menu?: Array<{ to: string; label: string }> };
}

export function TelescopeSwitcher({ isDark, scopes, activeId, search, onDark = false, hrefFor, pairLink }: Props) {
  const { t } = useTranslation('settings');
  const muted = 'text-slate-400';
  const { isNight } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRoot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    const onDown = (e: MouseEvent) => { if (menuRoot.current && !menuRoot.current.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [menuOpen]);

  return (
    // Wraps and can shrink at every width: a row of long names must never push the rest of the header, Stop all above all, off the screen.
    <nav aria-label={t('telescopeControl.center.switcher')} className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
      <ul className="flex min-w-0 flex-[1_1_0%] flex-wrap items-center gap-2">
        {scopes.map((scope, index) => {
          const active = scope.id === activeId;
          const state = scope.online === null ? 'checking' : scope.online ? 'online' : 'offline';
          return (
            <li key={scope.id} className="min-w-0 max-w-full">
              <Link
                to={hrefFor ? hrefFor(scope.id) : `/control/${encodeURIComponent(scope.id)}${search}`}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex h-9 max-w-full items-center gap-2 rounded-xl px-3 text-sm font-medium transition ${
                  active
                    // The soft banner is pale on Light, so the chosen name takes the amber that theme uses for text.
                    ? onDark ? (isDark ? 'bg-white/10 text-accent-400' : 'bg-white/10 text-accent-700') : isDark ? 'bg-slate-800 text-accent-400' : 'bg-slate-200 text-accent-700'
                    : onDark ? 'text-white/80 hover:bg-white/10' : isDark ? 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-800'
                }`}
              >
                {/* One dot: the telescope's own color, faded while it does not answer. A second green dot for "online" sat beside it. */}
                <span
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${state === 'offline' ? 'opacity-30' : state === 'checking' ? 'animate-pulse' : ''}`}
                  style={{ backgroundColor: nightSafeColor(scope.color, isNight, index) }}
                  role="img"
                  aria-label={t(`telescopeControl.center.${state}`)}
                />
                <span className="max-w-[18rem] truncate" title={scope.name}>{scope.name}</span>
                {scope.model && <span className={`hidden shrink-0 text-xs ${scopes.length > 1 ? '2xl:inline' : 'xl:inline'} ${muted}`}>{scope.model}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
      {pairLink && (pairLink.menu ? (
        // The icon opens a small dropdown: the full controls or the two pictures alone.
        <div ref={menuRoot} className={`relative ${pairLink.wideOnly ? 'hidden 2xl:block' : ''}`}>
          <Tip text={menuOpen ? null : pairLink.label} describe={false} below className="inline-flex">
            <button
              type="button"
              onClick={() => setMenuOpen(open => !open)}
              aria-label={pairLink.label}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${muted} hover:text-accent-500`}
            >
              <Columns2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tip>
          <div
            role="menu"
            aria-label={pairLink.label}
            hidden={!menuOpen}
            className={`absolute right-0 top-full z-50 mt-1 min-w-[10.5rem] rounded-xl border p-1 shadow-xl ${onDark ? 'border-white/15 bg-slate-900' : isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
          >
            {pairLink.menu.map(item => (
              <Link
                key={item.to}
                to={item.to}
                role="menuitem"
                onClick={() => setMenuOpen(false)}
                className={`block rounded-lg px-3 py-1.5 text-sm font-medium transition ${onDark || isDark ? 'text-slate-200 hover:bg-slate-800' : 'text-slate-700 hover:bg-slate-100'}`}
              >
                {item.label}
              </Link>
            ))}
          </div>
        </div>
      ) : (
        // An icon with the label as its name and tooltip, so it takes as little of the bar as it can.
        <Tip text={pairLink.label} describe={false} below className={pairLink.wideOnly ? 'hidden 2xl:inline-flex' : 'inline-flex'}>
          <Link
            to={pairLink.to}
            aria-label={pairLink.label}
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${muted} hover:text-accent-500`}
          >
            <Columns2 className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Tip>
      ))}
      <Link
        to="/settings?tab=hardware"
        title={t('telescopeControl.center.manage')}
        aria-label={t('telescopeControl.center.manage')}
        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${muted} hover:text-accent-500`}
      >
        <Settings className="h-4 w-4" aria-hidden="true" />
      </Link>
    </nav>
  );
}
