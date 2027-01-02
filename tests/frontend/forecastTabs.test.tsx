// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { ForecastTabs } from '../../src/components/forecast/ForecastTabs';
import { FORECAST_TABS, forecastHref, useForecastTab } from '../../src/lib/forecastTab';

/** The Forecast page's tabs: the tab list, the tab a link names, and the tab kept from the last visit. */
beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => localStorage.clear());

function Current() {
  return <span>{useForecastTab()[0]}</span>;
}
const openAt = (url: string) => renderToStaticMarkup(<MemoryRouter initialEntries={[url]}><Current /></MemoryRouter>);

describe('ForecastTabs', () => {
  it('selects the active tab and puts only that one in the tab order', () => {
    const html = renderToStaticMarkup(<ForecastTabs active="ahead" onChange={() => {}} isDark />);
    const tabs = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('[role="tab"]')];
    expect(tabs).toHaveLength(FORECAST_TABS.length);
    const active = tabs.filter(t => t.getAttribute('aria-selected') === 'true');
    expect(active.map(t => t.textContent)).toEqual(['Nights ahead']);
    expect(tabs.filter(t => t.getAttribute('tabindex') === '0')).toEqual(active);
    expect(active[0].getAttribute('aria-controls')).toBe('forecast-panel-ahead');
  });
});

describe('useForecastTab', () => {
  it('opens on Tonight the first time', () => {
    expect(openAt('/forecast')).toBe('<span>tonight</span>');
  });
  it('opens on the tab chosen last time', () => {
    localStorage.setItem('nebulis-forecast-tab', 'events');
    expect(openAt('/forecast')).toBe('<span>events</span>');
  });
  it('opens the tab a link names, whatever was chosen last time', () => {
    localStorage.setItem('nebulis-forecast-tab', 'events');
    expect(openAt(forecastHref('tonight'))).toBe('<span>tonight</span>');
  });
  it('ignores a tab that does not exist, in the address and in storage', () => {
    localStorage.setItem('nebulis-forecast-tab', 'weekly');
    expect(openAt('/forecast?tab=yearly')).toBe('<span>tonight</span>');
  });
});
