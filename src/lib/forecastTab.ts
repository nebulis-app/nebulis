import { useSearchParams } from 'react-router-dom';
import { setUiSetting } from './uiSettings';

export const FORECAST_TABS = ['tonight', 'ahead', 'site', 'events'] as const;
export type ForecastTab = (typeof FORECAST_TABS)[number];
const KEY = 'nebulis-forecast-tab';

const asTab = (value: string | null): ForecastTab | null => FORECAST_TABS.find(tab => tab === value) ?? null;

function savedTab(): ForecastTab | null {
  try { return asTab(localStorage.getItem(KEY)); } catch { return null; }
}

/**
 * The Forecast page's open tab. A link that names one (`/forecast?tab=events`) wins, so a card about the ISS never lands
 * on tonight's weather. Without one it is the tab used last, and Tonight the first time. Only a tab picked by hand is kept.
 */
export function useForecastTab(): [ForecastTab, (tab: ForecastTab) => void] {
  const [params, setParams] = useSearchParams();
  const select = (tab: ForecastTab) => {
    setUiSetting(KEY, tab);
    setParams(prev => { const next = new URLSearchParams(prev); next.set('tab', tab); return next; }, { replace: true });
  };
  return [asTab(params.get('tab')) ?? savedTab() ?? 'tonight', select];
}

/** The address of one tab, for links from other pages. */
export const forecastHref = (tab: ForecastTab) => `/forecast?tab=${tab}`;
export const forecastTabId = (tab: ForecastTab) => `forecast-tab-${tab}`;
export const forecastPanelId = (tab: ForecastTab) => `forecast-panel-${tab}`;
