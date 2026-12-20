// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18n from '../../src/i18n';
import { ForecastTabs } from '../../src/components/forecast/ForecastTabs';
import { useForecastTab } from '../../src/lib/forecastTab';

/** The Forecast page in four tabs: the tab list, and the tab kept from the last visit. */
beforeAll(async () => {
  await i18n.changeLanguage('en');
});

beforeEach(() => localStorage.clear());

function Current() {
  const [tab] = useForecastTab();
  return <span>{tab}</span>;
}

describe('ForecastTabs', () => {
  it('lists the four tabs, the active one selected and the only one in the tab order', () => {
    const html = renderToStaticMarkup(<ForecastTabs active="site" onChange={() => {}} isDark />);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const tabs = [...doc.querySelectorAll('[role="tab"]')];
    expect(tabs.map(t => t.textContent)).toEqual(['Tonight', 'Nights ahead', 'My site', 'Sky events']);
    expect(tabs.map(t => t.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true', 'false']);
    expect(tabs.map(t => t.getAttribute('tabindex'))).toEqual(['-1', '-1', '0', '-1']);
    expect(tabs[2].getAttribute('aria-controls')).toBe('forecast-panel-site');
    expect(doc.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Forecast sections');
  });
});

describe('useForecastTab', () => {
  it('opens on Tonight the first time', () => {
    expect(renderToStaticMarkup(<Current />)).toBe('<span>tonight</span>');
  });

  it('opens on the tab chosen last time', () => {
    localStorage.setItem('nebulis-forecast-tab', 'events');
    expect(renderToStaticMarkup(<Current />)).toBe('<span>events</span>');
  });

  it('ignores a value that is not a tab', () => {
    localStorage.setItem('nebulis-forecast-tab', 'weekly');
    expect(renderToStaticMarkup(<Current />)).toBe('<span>tonight</span>');
  });
});
