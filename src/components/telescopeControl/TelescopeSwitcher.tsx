/**
 * The row of telescopes at the top of the control center. Each is a link to its own address, so a telescope can be bookmarked and the
 * browser's back button steps between them. The color is the one chosen for the telescope in Settings; the dot fades while it does not answer.
 */
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Columns2, Settings } from 'lucide-react';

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
  /** The Side by side or Single view link, after the pills. */
  /** `wideOnly` keeps it to very wide windows: the testing link (one telescope shown twice) must never cost the bar its single row. */
  pairLink?: { to: string; label: string; wideOnly?: boolean };
}

export function TelescopeSwitcher({ isDark, scopes, activeId, search, onDark = false, hrefFor, pairLink }: Props) {
  const { t } = useTranslation('settings');
  const muted = onDark ? 'text-white/60' : isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <nav aria-label={t('telescopeControl.center.switcher')} className="flex flex-wrap items-center gap-2">
      <ul className="flex flex-wrap items-center gap-2">
        {scopes.map(scope => {
          const active = scope.id === activeId;
          const state = scope.online === null ? 'checking' : scope.online ? 'online' : 'offline';
          return (
            <li key={scope.id}>
              <Link
                to={hrefFor ? hrefFor(scope.id) : `/control/${encodeURIComponent(scope.id)}${search}`}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-sm transition ${
                  active
                    ? `border-accent-500 bg-accent-500/10 font-medium ${onDark ? 'text-white' : ''}`
                    : onDark ? 'border-white/20 text-white/80 hover:border-white/40' : isDark ? 'border-slate-700 hover:border-slate-500' : 'border-slate-300 hover:border-slate-400'
                }`}
              >
                {/* One dot: the telescope's own color, faded while it does not answer. A second green dot for "online" sat beside it. */}
                <span
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${state === 'offline' ? 'opacity-30' : state === 'checking' ? 'animate-pulse' : ''}`}
                  style={{ backgroundColor: scope.color }}
                  role="img"
                  aria-label={t(`telescopeControl.center.${state}`)}
                />
                <span>{scope.name}</span>
                {scope.model && <span className={`hidden text-xs xl:inline ${muted}`}>{scope.model}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
      {pairLink && (
        // An icon with the label as its name and tooltip, so it never widens the bar enough to wrap it.
        <Link
          to={pairLink.to}
          title={pairLink.label}
          aria-label={pairLink.label}
          className={`${pairLink.wideOnly ? 'hidden 2xl:inline-flex' : 'inline-flex'} h-9 w-9 items-center justify-center rounded-xl ${muted} hover:text-accent-500`}
        >
          <Columns2 className="h-4 w-4" aria-hidden="true" />
        </Link>
      )}
      <Link
        to="/settings?tab=hardware"
        title={t('telescopeControl.center.manage')}
        aria-label={t('telescopeControl.center.manage')}
        className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${muted} hover:text-accent-500`}
      >
        <Settings className="h-4 w-4" aria-hidden="true" />
      </Link>
    </nav>
  );
}
