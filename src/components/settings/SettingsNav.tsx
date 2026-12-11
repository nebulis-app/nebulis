import { cloneElement, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getUpdateStatus } from '../../lib/api/update';
import { TourAnchor } from '../tour/TourAnchor';
import { SettingsSearch, type SettingsSearchTarget } from './SettingsSearch';

import { SETTINGS_SECTION_LABELS, visibleSettingsNav, type SettingsNavItem } from './settingsNavItems';

type NavRow =
  | { kind: 'item'; item: SettingsNavItem }
  | { kind: 'parent'; labelKey: string; children: SettingsNavItem[] };

/** Fold consecutive items that share a `parentLabelKey` under one sub-heading. */
function navRows(items: SettingsNavItem[]): NavRow[] {
  const rows: NavRow[] = [];
  for (const item of items) {
    const last = rows[rows.length - 1];
    if (item.parentLabelKey === undefined) rows.push({ kind: 'item', item });
    else if (last?.kind === 'parent' && last.labelKey === item.parentLabelKey) last.children.push(item);
    else rows.push({ kind: 'parent', labelKey: item.parentLabelKey, children: [item] });
  }
  return rows;
}

interface Props {
  activeGroupId: string;
  activeItemId: string | null;
  onNavigateGroup: (id: string) => void;
  onNavigateItem: (id: string) => void;
  onSearchSelect: (target: SettingsSearchTarget) => void;
  isDark: boolean;
  isAdmin?: boolean;
}

export function SettingsNav({
  activeGroupId,
  activeItemId,
  onNavigateGroup,
  onNavigateItem,
  onSearchSelect,
  isDark,
  isAdmin = true,
}: Props) {
  const { t } = useTranslation('settings');
  const visible = visibleSettingsNav(isAdmin);
  // The heading above these groups is only drawn when a section starts, so the
  // active group's section is what decides whether that heading looks current.
  const activeSection = visible.find(g => g.id === activeGroupId)?.section;

  // Same query key as SoftwareUpdateCard / the top nav's Settings badge, so
  // this rides their cache instead of firing its own request.
  const { data: updateStatus } = useQuery({
    queryKey: ['update-status'],
    queryFn: getUpdateStatus,
    enabled: isAdmin,
    refetchInterval: 60_000,
  });
  const hasUpdateAvailable = updateStatus?.updateAvailable ?? false;

  return (
    <>
      {/* Desktop: sticky left sidebar. Hidden below `lg`, where the strip
          below takes over. */}
      <nav className="hidden lg:block sticky top-24 w-56 shrink-0 self-start">
        <div className="mb-4 px-0.5">
          <SettingsSearch isDark={isDark} isAdmin={isAdmin} onSelect={onSearchSelect} />
        </div>
        {/* Scrolls on its own when the window is too short for the whole list, since a sticky sidebar cannot scroll with the page. */}
        <ul className="max-h-[calc(100dvh-10.5rem)] space-y-0.5 overflow-y-auto">
          {visible.map((group, index) => {
            const startsSection = index > 0 && group.section !== visible[index - 1].section;
            const sectionLabelKey = SETTINGS_SECTION_LABELS[group.section];
            const Icon = group.icon;
            const isActive = group.id === activeGroupId;
            const isDanger = group.danger;
            return (
              <li
                key={group.id}
                className={
                  startsSection
                    ? `border-t pt-4 ${isDark ? 'border-slate-800' : 'border-slate-200'}`
                    : undefined
                }
              >
                {startsSection && sectionLabelKey && (
                  <div className={`px-2.5 pb-1 pt-1 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] ${
                    group.section === activeSection
                      ? isDark ? 'text-slate-300' : 'text-slate-700'
                      : 'text-slate-500'
                  }`}>
                    {t(sectionLabelKey)}
                  </div>
                )}
                <TourAnchor id={`settings-nav-${group.id}`}>
                <button
                  onClick={() => onNavigateGroup(group.id)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[0.8125rem] font-medium transition-colors ${
                    isActive
                      ? isDanger
                        ? isDark ? 'bg-red-500/10 text-red-400' : 'bg-red-50 text-red-600'
                        : isDark ? 'bg-slate-800 text-accent-400' : 'bg-accent-100 text-accent-700'
                      : isDanger
                        ? isDark ? 'text-slate-500 hover:bg-slate-900 hover:text-red-400' : 'text-slate-500 hover:bg-slate-100 hover:text-red-600'
                        : isDark ? 'text-slate-400 hover:bg-slate-900 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {t(group.labelKey)}
                  {group.items && group.items.length > 1 && (
                    isActive
                      ? <ChevronDown className="ml-auto w-3.5 h-3.5 shrink-0 opacity-60" />
                      : <ChevronRight className="ml-auto w-3.5 h-3.5 shrink-0 opacity-40" />
                  )}
                  {group.id === 'updates' && hasUpdateAvailable && (
                    <span className="ml-auto flex items-center justify-center w-4 h-4 rounded-full bg-red-500 text-white text-[0.625rem] font-bold leading-none shrink-0">
                      1
                    </span>
                  )}
                </button>
                </TourAnchor>

                {group.items && isActive && (
                  <ul className={`mt-0.5 ml-[1.125rem] space-y-0.5 border-l pl-3.5 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                    {navRows(group.items).map(row => {
                      const itemClass = (active: boolean) =>
                        `block w-full rounded-lg px-2.5 py-1.5 text-left text-[0.8125rem] font-medium transition-colors ${
                          active
                            ? isDark ? 'text-accent-400' : 'text-accent-700'
                            : isDark ? 'text-slate-500 hover:text-slate-300' : 'text-slate-500 hover:text-slate-800'
                        }`;
                      if (row.kind === 'item') {
                        return (
                          <li key={row.item.id}>
                            <button onClick={() => onNavigateItem(row.item.id)} className={itemClass(row.item.id === activeItemId)}>
                              {t(row.item.labelKey)}
                            </button>
                          </li>
                        );
                      }
                      // A sub-heading: opens its first child, and stays lit while any child is open.
                      const childActive = row.children.some(c => c.id === activeItemId);
                      return (
                        <li key={row.labelKey}>
                          <button onClick={() => onNavigateItem(row.children[0].id)} className={`${itemClass(childActive)} flex items-center`}>
                            {t(row.labelKey)}
                            <ChevronDown className="ml-auto w-3 h-3 shrink-0 opacity-50" />
                          </button>
                          <ul className={`mt-0.5 ml-2.5 space-y-0.5 border-l pl-2.5 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                            {row.children.map(child => (
                              <li key={child.id}>
                                <button onClick={() => onNavigateItem(child.id)} className={itemClass(child.id === activeItemId)}>
                                  {t(child.labelKey)}
                                </button>
                              </li>
                            ))}
                          </ul>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Mobile/tablet: horizontal scrollable strip, same interaction as the
          old top-tab design. A second strip of sub-tabs appears under it when
          the active group has items — this is the "top tabs + sub-tabs"
          layout kept alive as the responsive fallback for the sidebar above. */}
      {/* `contents`, so the strip below sticks across the whole settings page, not only inside this wrapper. */}
      <div className="contents lg:hidden">
        <div className="pb-3">
          <SettingsSearch isDark={isDark} isAdmin={isAdmin} onSelect={onSearchSelect} />
        </div>
        <TabStrip
          activeId={activeGroupId}
          items={visible.map(g => ({
            id: g.id,
            label: t(g.labelKey),
            icon: g.icon,
            danger: g.danger,
            badge: g.id === 'updates' && hasUpdateAvailable,
          }))}
          onSelect={onNavigateGroup}
          isDark={isDark}
          // The guided tour anchors on `settings-nav-<group.id>` (see steps.ts).
          // The desktop sidebar above carries it directly; below the `lg`
          // breakpoint that sidebar is `hidden`, so without this the anchor
          // never resolves and the tour's "telescopes"/"settings" steps hang
          // forever waiting for an element that will never mount.
          tourAnchorPrefix="settings-nav-"
        />
        {(() => {
          const activeGroup = visible.find(g => g.id === activeGroupId);
          if (!activeGroup?.items) return null;
          return (
            <TabStrip
              activeId={activeItemId ?? activeGroup.items[0].id}
              // One strip, no third row on a phone: a child carries its heading in its label.
              items={activeGroup.items.map(i => ({ id: i.id, label: i.parentLabelKey ? `${t(i.parentLabelKey)} · ${t(i.labelKey)}` : t(i.labelKey) }))}
              onSelect={onNavigateItem}
              isDark={isDark}
              compact
            />
          );
        })()}
      </div>
    </>
  );
}

interface TabStripItem {
  id: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  danger?: boolean;
  badge?: boolean;
}

/** Underlined horizontal tab strip. Ported from the pre-sidebar `SettingsTabs`
 *  so mobile keeps the same proven interaction; reused a second time, in
 *  `compact` mode, for the sub-item row under a group that has one. */
function TabStrip({
  activeId,
  items,
  onSelect,
  isDark,
  compact = false,
  tourAnchorPrefix,
}: {
  activeId: string;
  items: TabStripItem[];
  onSelect: (id: string) => void;
  isDark: boolean;
  compact?: boolean;
  /** When set, each tab is wrapped in a `<TourAnchor id={prefix + item.id}>`. */
  tourAnchorPrefix?: string;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [underline, setUnderline] = useState<{ left: number; width: number } | null>(null);

  useEffect(() => {
    function measure() {
      const el = refs.current[activeId];
      if (!el) return setUnderline(null);
      setUnderline({ left: el.offsetLeft, width: el.offsetWidth });
    }
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [activeId, items.length]);

  const isDanger = items.find(i => i.id === activeId)?.danger;

  return (
    <div
      className={`${compact ? '' : 'sticky top-16 z-30 -mx-4 sm:-mx-6 backdrop-blur-xl border-b'} px-4 sm:px-6 ${
        compact ? '' : isDark ? 'bg-slate-950/85 border-slate-800' : 'bg-white/85 border-slate-200'
      }`}
    >
      <div
        className={`relative flex items-center gap-1 overflow-x-auto no-scrollbar max-lg:pr-8 max-lg:[mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)] ${compact ? 'h-9 border-b' : 'h-12'} ${
          compact ? (isDark ? 'border-slate-800/70' : 'border-slate-100') : ''
        }`}
      >
        {items.map(item => {
          const Icon = item.icon;
          const isActive = item.id === activeId;
          const isItemDanger = item.danger;
          const button = (
            <button
              ref={el => { refs.current[item.id] = el; }}
              onClick={() => onSelect(item.id)}
              className={`relative flex items-center gap-2 h-full whitespace-nowrap font-medium transition-colors ${
                compact ? 'px-3 text-[0.75rem]' : 'px-4 text-[0.8125rem]'
              } ${
                isActive
                  ? isItemDanger
                    ? isDark ? 'text-red-400' : 'text-red-600'
                    : isDark ? 'text-accent-400' : 'text-accent-600'
                  : isItemDanger
                    ? isDark ? 'text-slate-500 hover:text-red-400' : 'text-slate-400 hover:text-red-600'
                    : isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {Icon && <Icon className="w-4 h-4" />}
              {item.label}
              {item.badge && (
                <span className="absolute top-1.5 right-1.5 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-red-500 text-white text-[0.625rem] font-bold leading-none">
                  1
                </span>
              )}
            </button>
          );
          if (!tourAnchorPrefix) return cloneElement(button, { key: item.id });
          return (
            <TourAnchor key={item.id} id={`${tourAnchorPrefix}${item.id}`}>
              {button}
            </TourAnchor>
          );
        })}
        {underline && (
          <span
            aria-hidden
            className={`absolute bottom-0 rounded-full transition-all duration-200 ease-out ${
              compact ? 'h-[1.5px]' : 'h-[2px]'
            } ${isDanger ? 'bg-red-500' : 'bg-accent-500'}`}
            style={{ left: underline.left, width: underline.width }}
          />
        )}
      </div>
    </div>
  );
}
