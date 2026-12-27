import { useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../hooks/useTheme';
import { useClickOutside } from '../hooks/useClickOutside';
import type { NavItemId } from '../hooks/useNavVisibility';
import { NAV_LINK_CONFIG } from './Layout';
import { navTabSize } from '../lib/navFit';

interface Props {
  /** The tabs that did not fit, in the user's own order. */
  items: { id: NavItemId; labelKey: string }[];
  activeClass: string;
  compact: boolean;
}

/** The end of the top bar when it has more tabs than fit. */
export function NavMoreMenu({ items, activeClass, compact }: Props) {
  const { t } = useTranslation('common');
  const { isDark, isNight, isSpace } = useTheme();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useClickOutside(box, () => setOpen(false), { enabled: open, closeOnEscape: true });
  const here = items.some(item => NAV_LINK_CONFIG[item.id].isActive(pathname));
  const idle = isNight ? 'text-red-600 hover:text-red-500' : isDark ? 'text-slate-400 hover:text-slate-100' : 'text-slate-500 hover:text-slate-900';

  return (
    <div ref={box} className="relative" onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(now => !now)}
        className={`flex items-center gap-1 rounded-xl font-medium transition-colors ${navTabSize(compact)} ${here ? activeClass : idle}`}
      >
        {t('nav.more')}
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {open && (
        <ul className={`absolute left-0 top-full z-50 mt-2 w-56 rounded-2xl border p-1.5 shadow-2xl ${
          isNight ? 'bg-[#0a0000] border-[#2a0808]' : isSpace ? 'bg-[#0d0b1f] border-[#1e1a40]' : isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
        }`}>
          {items.map(item => {
            const { to, icon, isActive } = NAV_LINK_CONFIG[item.id];
            const active = isActive(pathname);
            return (
              <li key={item.id}>
                <Link to={to} onClick={() => setOpen(false)} aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${active ? activeClass : idle}`}>
                  <span aria-hidden="true">{icon}</span>
                  {t(item.labelKey)}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
