/**
 * Settings on a phone or tablet: every page in one grouped list, a tap away, with search on top. A page opened from it replaces
 * the list and has a way back on top (SettingsPageBar). From `lg` up the sidebar in SettingsNav does this job.
 */
import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getUpdateStatus } from '../../lib/api/update';
import { TourAnchor } from '../tour/TourAnchor';
import { SettingsSearch, type SettingsSearchTarget } from './SettingsSearch';
import { SETTINGS_SECTION_LABELS, visibleSettingsNav, type SettingsNavGroup } from './settingsNavItems';

interface Props {
  isDark: boolean;
  isAdmin: boolean;
  onOpen: (group: string, section?: string) => void;
  onSearchSelect: (target: SettingsSearchTarget) => void;
}

export function SettingsMenu({ isDark, isAdmin, onOpen, onSearchSelect }: Props) {
  const { t } = useTranslation('settings');
  // Same query key as the sidebar and the top bar's badge.
  const { data: updateStatus } = useQuery({ queryKey: ['update-status'], queryFn: getUpdateStatus, enabled: isAdmin, refetchInterval: 60_000 });

  const sections: { id: string; groups: SettingsNavGroup[] }[] = [];
  for (const group of visibleSettingsNav(isAdmin)) {
    const last = sections.at(-1);
    if (last?.id === group.section) last.groups.push(group);
    else sections.push({ id: group.section, groups: [group] });
  }

  const row = `flex min-h-11 w-full items-center gap-3 px-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500/60 ${
    isDark ? 'text-slate-200 hover:bg-slate-800/60' : 'text-slate-800 hover:bg-slate-50'}`;
  const chevron = <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-slate-500" aria-hidden />;

  return (
    <nav aria-label={t('hero.title')} data-settings-menu>
      <SettingsSearch isDark={isDark} isAdmin={isAdmin} onSelect={onSearchSelect} />
      <div className="mt-6 gap-6 md:columns-2">
        {sections.map(section => {
          const label = SETTINGS_SECTION_LABELS[section.id];
          return (
            <section key={section.id} className="mb-6 break-inside-avoid">
              {label && <h2 className="px-1 pb-2 text-xs font-semibold text-slate-500">{t(label)}</h2>}
              <div className={`divide-y overflow-hidden rounded-2xl border ${isDark ? 'divide-slate-800 border-slate-800 bg-slate-900' : 'divide-slate-200 border-slate-200 bg-white'}`}>
                {section.groups.map(group => {
                  const Icon = group.icon;
                  const items = group.items && group.items.length > 1 ? group.items : null;
                  const icon = <Icon className={`h-4 w-4 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />;
                  return (
                    <TourAnchor key={group.id} id={`settings-nav-${group.id}`} className="block">
                      {items ? (
                        // A group with pages of its own names them right here, so each is one tap and not two.
                        <div role="group" aria-label={t(group.labelKey)} className="pb-1">
                          <div aria-hidden className={`flex min-h-11 items-center gap-3 px-4 text-sm font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{icon}{t(group.labelKey)}</div>
                          {items.map(item => (
                            <button key={item.id} type="button" onClick={() => onOpen(group.id, item.id)} className={`${row} pl-11 text-sm`}>
                              {t(item.labelKey)}{chevron}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <button type="button" onClick={() => onOpen(group.id, group.items?.[0]?.id)} className={`${row} text-sm font-medium`}>
                          {icon}
                          {t(group.labelKey)}
                          {group.id === 'updates' && updateStatus?.updateAvailable && (
                            <span className="grid h-4 w-4 place-items-center rounded-full bg-red-500 text-[0.625rem] font-bold leading-none text-white">1</span>
                          )}
                          {chevron}
                        </button>
                      )}
                    </TourAnchor>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </nav>
  );
}

/** The top of one settings page on a phone or tablet: the way back to the list, and which page this is. */
export function SettingsPageBar({ group, sectionId, isDark, onBack }: { group: SettingsNavGroup; sectionId: string | null; isDark: boolean; onBack: () => void }) {
  const { t } = useTranslation('settings');
  const heading = useRef<HTMLHeadingElement>(null);
  const item = group.items && group.items.length > 1 ? group.items.find(i => i.id === sectionId) : undefined;
  const page = `${group.id}/${sectionId ?? ''}`;

  // The list was scrolled to the row that was tapped; the page starts at its top, and a screen reader hears its name.
  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [page]);

  return (
    <div className={`sticky top-(--nav-h) z-30 -mx-4 -mt-8 flex h-14 items-center gap-1 border-b px-4 backdrop-blur-xl sm:-mx-6 sm:px-6 ${isDark ? 'border-slate-800 bg-slate-950/85' : 'border-slate-200 bg-white/85'}`}>
      <button
        type="button"
        onClick={onBack}
        aria-label={t('nav.allSettings')}
        className={`-ml-2.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-accent-400' : 'text-slate-500 hover:bg-slate-200 hover:text-accent-600'}`}
      >
        <ChevronLeft className="h-6 w-6" aria-hidden />
      </button>
      <h1 ref={heading} tabIndex={-1} className={`min-w-0 truncate font-display text-lg font-semibold outline-none ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
        {item ? t(item.labelKey) : t(group.labelKey)}
        {item && <span className="ml-2 font-sans text-sm font-normal text-slate-500">{t(group.labelKey)}</span>}
      </h1>
    </div>
  );
}
