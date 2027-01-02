// @vitest-environment jsdom
/** A night's recorded weather is shown in the units chosen in Settings, on the Conditions card and on paper. */
import { describe, it, expect, beforeAll } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { ConditionsPanel } from '../../src/components/observationDetail/ConditionsPanel';
import { NightReport } from '../../src/pages/print/NightReport';

beforeAll(async () => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  await i18n.changeLanguage('en');
});

const weather = { temperature: 10, dewPoint: 5, humidity: 70, cloudCover: 20, windSpeed: 20 };
const METRIC = { temperatureUnit: 'celsius', windSpeedUnit: 'kmh' };
const US = { temperatureUnit: 'fahrenheit', windSpeedUnit: 'mph' };

function textOf(ui: ReactElement, settings: object): string {
  // Everything the screens ask for is seeded or left empty, so nothing is fetched.
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false, staleTime: Infinity } } });
  client.setQueryData(['settings'], settings);
  client.setQueryData(['observation', 'M42', '2026-10-31'], { objectName: 'Orion Nebula', weather });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <ThemeProvider>{ui}</ThemeProvider>
      </QueryClientProvider>,
    );
  });
  const text = host.textContent ?? '';
  act(() => root.unmount());
  host.remove();
  return text;
}

describe('Conditions card', () => {
  const card = <ConditionsPanel weather={weather as never} tempUnit="celsius" night="2026-10-31" siteId={null} />;

  it('shows the wind in km/h when km/h is chosen', () => {
    const text = textOf(card, METRIC);
    expect(text).toContain('20 km/h');
    expect(text).not.toContain('mph');
  });

  it('shows the wind in mph when mph is chosen', () => {
    expect(textOf(card, US)).toContain('12 mph');
  });
});

describe('printed night report', () => {
  const report = (
    <MemoryRouter initialEntries={['/M42/2026-10-31']}>
      <Routes><Route path="/:objectId/:date" element={<NightReport />} /></Routes>
    </MemoryRouter>
  );

  it('prints °C and km/h for a metric setup', () => {
    const text = textOf(report, METRIC);
    for (const value of ['10 °C', '5 °C', '20 km/h']) expect(text).toContain(value);
  });

  it('prints °F and mph for a US setup', () => {
    const text = textOf(report, US);
    for (const value of ['50 °F', '41 °F', '12 mph']) expect(text).toContain(value);
    expect(text).not.toContain('°C');
    expect(text).not.toContain('km/h');
  });
});
