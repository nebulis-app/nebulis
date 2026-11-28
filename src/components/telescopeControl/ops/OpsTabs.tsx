/** The control center's four sections. Keyboard: left and right arrows move between them. */
import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import { OPS_TABS, tabId, panelId, type OpsTab } from './helpers';
import { TAB_ACTIVE } from '../../filters/selection';

/** `onDark` is for the tabs inside the control page's banner, which is dark in every theme. */
export function OpsTabs({ active, onChange, onDark = false, suffix = '' }: { active: OpsTab; onChange: (tab: OpsTab) => void; onDark?: boolean; suffix?: string }) {
  const { t } = useTranslation('settings');
  const { isDark} = useTheme();

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, tab: OpsTab) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = OPS_TABS[(OPS_TABS.indexOf(tab) + step + OPS_TABS.length) % OPS_TABS.length];
    onChange(next);
    document.getElementById(tabId(next, suffix))?.focus();
  }

  return (
    <div role="tablist" aria-label={t('telescopeControl.ops.tabs.label')} className="flex items-center gap-1 overflow-x-auto no-scrollbar">
      {OPS_TABS.map(tab => {
        const isActive = tab === active;
        return (
          <button
            key={tab}
            id={tabId(tab, suffix)}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-controls={panelId(tab, suffix)}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(tab)}
            onKeyDown={e => onKeyDown(e, tab)}
            className={`font-display text-[0.8125rem] font-medium inline-flex items-center px-3.5 py-2.5 border-b-2 -mb-px whitespace-nowrap transition ${
              isActive
                // Over a picture the ground is always dark, so the Light theme's darker amber would not read.
                ? onDark ? 'border-accent-400 text-accent-400' : TAB_ACTIVE
                : `border-transparent ${onDark ? 'text-white/60 hover:text-white' : isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`
            }`}
          >
            {t(`telescopeControl.ops.tabs.${tab}`)}
          </button>
        );
      })}
    </div>
  );
}
