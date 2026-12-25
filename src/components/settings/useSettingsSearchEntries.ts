import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { foldText } from '../../lib/goTo';
import { SETTINGS_SEARCH_INDEX } from './settingsSearchIndex';
import { visibleSettingsNav } from './settingsNavItems';

/** Every setting the person may open, named in their language. Read by the box in Settings and by the app's own search. */
export function useSettingsSearchEntries(isAdmin: boolean) {
  const { t } = useTranslation('settings');
  const { t: tCommon } = useTranslation('common');
  // Built per language and role, not per keystroke.
  return useMemo(() => {
    const nav = visibleSettingsNav(isAdmin);
    return SETTINGS_SEARCH_INDEX.flatMap(e => {
      const group = nav.find(g => g.id === e.group);
      if (!group) return [];
      const item = e.section ? group.items?.find(i => i.id === e.section) : undefined;
      // A section filtered out for this role (e.g. Users for a non-admin) hides its entries.
      if (e.section && group.items && !item) return [];
      const label = e.ns === 'common' ? tCommon(e.labelKey) : t(e.labelKey);
      const groupLabel = t(group.labelKey);
      const trail = item && group.items!.length > 1 ? `${groupLabel} › ${t(item.labelKey)}` : groupLabel;
      return [{
        key: `${e.group}/${e.section ?? ''}/${e.labelKey}`,
        group: e.group,
        section: e.section,
        label,
        trail,
        keywords: e.keywords ?? '',
        haystack: foldText(`${label} ${trail} ${e.keywords ?? ''}`),
        normLabel: foldText(label),
      }];
    });
  }, [isAdmin, t, tCommon]);
}

/** The address that opens Settings on one setting. `find` names the row to scroll to. */
export function settingHref(target: { group: string; section?: string; label?: string }): string {
  const params = new URLSearchParams({ tab: target.group });
  if (target.section) params.set('section', target.section);
  if (target.label) params.set('find', target.label);
  return `/settings?${params}`;
}
