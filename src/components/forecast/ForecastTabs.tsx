/**
 * The Forecast page's questions, one at a time: is tonight worth it, when is the next good night, what is my site's sky
 * like, and what crosses it. Arrow keys, Home and End move between the tabs, as in any tab list.
 */
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { pageTabClass } from '../ui/pageTabClass';
import { FORECAST_TABS as TABS, forecastPanelId, forecastTabId, type ForecastTab } from '../../lib/forecastTab';

export function ForecastTabs({ active, onChange, isDark }: { active: ForecastTab; onChange: (tab: ForecastTab) => void; isDark: boolean }) {
  const { t } = useTranslation('forecast');
  const list = useRef<HTMLDivElement>(null);

  // On a phone the row scrolls, and a link can open a tab that starts off screen.
  useEffect(() => {
    list.current?.querySelector(`#${forecastTabId(active)}`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active]);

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
      className="flex items-center gap-1 overflow-x-auto no-scrollbar">
      {TABS.map(id => (
        <button
          key={id}
          id={forecastTabId(id)}
          type="button"
          role="tab"
          aria-selected={active === id}
          aria-controls={active === id ? forecastPanelId(id) : undefined}
          tabIndex={active === id ? 0 : -1}
          onClick={() => onChange(id)}
          className={pageTabClass(active === id, isDark)}
        >
          {t(`forecastPage.tabs.${id}`)}
        </button>
      ))}
    </div>
  );
}
