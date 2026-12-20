/**
 * The Forecast page's four questions, one at a time: is tonight worth it, when is the next good night, what is my
 * site's sky like, and what crosses it. Tonight opens by default; the last tab chosen is kept for the next visit.
 * Arrow keys, Home and End move between the tabs, as in any tab list.
 */
import { useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { TAB_ACTIVE } from '../filters/selection';
import { FORECAST_TABS as TABS, forecastPanelId, forecastTabId, type ForecastTab } from '../../lib/forecastTab';

export function ForecastTabs({ active, onChange, isDark }: { active: ForecastTab; onChange: (tab: ForecastTab) => void; isDark: boolean }) {
  const { t } = useTranslation('forecast');
  const list = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: KeyboardEvent) => {
    const i = TABS.indexOf(active);
    const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length
      : e.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? TABS.length - 1
      : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(TABS[next]);
    list.current?.querySelector<HTMLButtonElement>(`#${forecastTabId(TABS[next])}`)?.focus();
  };

  return (
    <div ref={list} role="tablist" aria-label={t('forecastPage.tabs.label')} onKeyDown={onKeyDown}
      className={`flex items-center gap-1 overflow-x-auto border-b no-scrollbar ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
      {TABS.map(id => (
        <button
          key={id}
          id={forecastTabId(id)}
          type="button"
          role="tab"
          aria-selected={active === id}
          aria-controls={forecastPanelId(id)}
          tabIndex={active === id ? 0 : -1}
          onClick={() => onChange(id)}
          className={`-mb-px min-h-11 whitespace-nowrap border-b-2 px-3.5 py-2.5 font-display text-sm font-medium transition ${
            active === id ? TAB_ACTIVE : `border-transparent ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`
          }`}
        >
          {t(`forecastPage.tabs.${id}`)}
        </button>
      ))}
    </div>
  );
}
