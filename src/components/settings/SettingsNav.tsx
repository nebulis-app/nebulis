import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getUpdateStatus } from '../../lib/api/update';
import { TourAnchor } from '../tour/TourAnchor';
import { SettingsSearch, type SettingsSearchTarget } from './SettingsSearch';

import { SETTINGS_SECTION_LABELS, visibleSettingsNav } from './settingsNavItems';

interface Props {
  activeGroupId: string;
  activeItemId: string | null;
  onNavigateGroup: (id: string) => void;
  onNavigateItem: (id: string) => void;
  onSearchSelect: (target: SettingsSearchTarget) => void;
  isDark: boolean;
  isAdmin?: boolean;
}

/** The sidebar, from `lg` up. Below that, SettingsMenu lists the same pages. */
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
      <nav className="sticky top-[calc(var(--nav-h)+2rem)] w-56 shrink-0 self-start">
        <div className="mb-4 px-0.5">
          <SettingsSearch isDark={isDark} isAdmin={isAdmin} onSelect={onSearchSelect} />
        </div>
        {/* Scrolls on its own when the window is too short for the whole list, since a sticky sidebar cannot scroll with the page. */}
        <ul className="max-h-[calc(100dvh-10.5rem-var(--safe-top))] space-y-0.5 overflow-y-auto">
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
                        ? isDark ? 'bg-red-500/10 text-red-400' : 'bg-red-50 text-red-700'
                        : 'bg-slate-800 text-accent-400'
                      : isDanger
                        ? isDark ? 'text-slate-400 hover:bg-slate-900 hover:text-red-400' : 'text-slate-500 hover:bg-slate-100 hover:text-red-700'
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
                    {group.items.map(item => {
                      const itemActive = item.id === activeItemId;
                      return (
                        <li key={item.id}>
                          <button
                            onClick={() => onNavigateItem(item.id)}
                            className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-[0.8125rem] font-medium transition-colors ${
                              itemActive
                                ? isDark ? 'text-accent-400' : 'text-accent-700'
                                : isDark ? 'text-slate-500 hover:text-slate-300' : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            {t(item.labelKey)}
                          </button>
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
  );
}
