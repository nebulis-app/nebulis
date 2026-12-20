import { useState } from 'react';
import { setUiSetting } from './uiSettings';

export type ForecastTab = 'tonight' | 'ahead' | 'site' | 'events';
export const FORECAST_TABS: ForecastTab[] = ['tonight', 'ahead', 'site', 'events'];
const KEY = 'nebulis-forecast-tab';

/** The Forecast page's tab, Tonight unless another was chosen last time. */
export function useForecastTab(): [ForecastTab, (tab: ForecastTab) => void] {
  const [tab, setTab] = useState<ForecastTab>(() => {
    try {
      const saved = localStorage.getItem(KEY) as ForecastTab | null;
      return saved && FORECAST_TABS.includes(saved) ? saved : 'tonight';
    } catch { return 'tonight'; }
  });
  return [tab, (next: ForecastTab) => { setTab(next); setUiSetting(KEY, next); }];
}

export const forecastTabId = (tab: ForecastTab) => `forecast-tab-${tab}`;
export const forecastPanelId = (tab: ForecastTab) => `forecast-panel-${tab}`;
