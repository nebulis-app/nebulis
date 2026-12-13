// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n, { loadLanguage } from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import type { DewHeaterConfig, DewHeaterSettings, DewHeaterState } from '../../src/lib/api/seestarControl';
import type { ScopeTelemetry } from '../../src/lib/api/seestarScope';
import { DEW_HEATER_KEY, DewHeaterStatus } from '../../src/components/telescopeControl/DewHeaterStatus';
import { DewHeaterPanel } from '../../src/components/telescopeControl/ops/DewHeaterPanel';
import { DEW_HEATER_SETTINGS_KEY } from '../../src/components/telescopeControl/ops/helpers';
import { ArmPowerPanel } from '../../src/components/telescopeControl/ops/ArmPowerPanel';
import { NativeImaging } from '../../src/components/telescopeControl/NativeImaging';

beforeAll(async () => { await i18n.changeLanguage('en'); });
afterEach(async () => { await i18n.changeLanguage('en'); });

function render(node: ReactElement, seed?: (client: QueryClient) => void): string {
  const client = new QueryClient();
  seed?.(client);
  return renderToStaticMarkup(<ThemeProvider><MemoryRouter><QueryClientProvider client={client}>{node}</QueryClientProvider></MemoryRouter></ThemeProvider>);
}

const off: DewHeaterState = {
  enabled: false, mode: 'run', phase: 'off', heaterOn: null, ownedByGuard: false, marginC: null, powerPercent: null, reason: null, warning: null, lastCheckAt: null,
};
const status = (guard: Partial<DewHeaterState>, running = true) => render(
  <DewHeaterStatus isDark id="a" isAdmin running={running} />,
  client => client.setQueryData(DEW_HEATER_KEY('a'), { ...off, ...guard }),
);

describe('the dew heater guard on the mission card', () => {
  it('offers the switch, unticked, while a run goes and the guard is off', () => {
    const html = status({});
    expect(html).toContain('Auto dew heater');
    expect(html).not.toContain('checked');
  });

  it('says nothing when nothing runs and no guard is on', () => {
    expect(status({}, false)).toBe('');
  });

  it('says what it is doing', () => {
    const watching = { enabled: true, phase: 'watching' as const, ownedByGuard: true, heaterOn: true, powerPercent: 75, marginC: 1.04 };
    expect(status({ ...watching, reason: 'margin' })).toContain('Heater on at 75%: the optics are 1.0 °C above the dew point.');
    expect(status({ ...watching, reason: 'humidity' })).toContain('the air is very humid');
    expect(status({ ...watching, reason: 'lookAhead' })).toContain('closing in within the hour');
    expect(status({ ...watching, reason: 'minOn' })).toContain('minimum time');
    expect(status({ enabled: true, phase: 'watching', marginC: 6.2, heaterOn: false })).toContain('6.2 °C above the dew point, so no heat yet');
    expect(status({ enabled: true, phase: 'manual' })).toContain('You switched the heater yourself');
    expect(status({ enabled: true, phase: 'alreadyOn', heaterOn: true })).toContain('already on when the run started');
  });

  it('warns, as an alert', () => {
    for (const [warning, text] of [['noWeather', 'No forecast'], ['commandFailed', 'did not accept the heater command'], ['batteryLow', 'battery is low']] as const) {
      const html = status({ enabled: true, phase: 'watching', warning });
      expect(html).toContain(text);
      expect(html).toContain('role="alert"');
    }
  });

  it('shows a plan guard as a line only, never the switch, and not on the run card', () => {
    const plan = { enabled: true, mode: 'plan' as const, phase: 'watching' as const, marginC: 5, heaterOn: false };
    const planCard = render(<DewHeaterStatus isDark id="a" isAdmin running statusOnly />, c => c.setQueryData(DEW_HEATER_KEY('a'), { ...off, ...plan }));
    expect(planCard).toContain('no heat yet');
    expect(planCard).not.toContain('Auto dew heater');
    expect(status(plan)).toBe('');
  });

  it('is a tick box in the start form, off until someone ticks it', () => {
    const html = render(<NativeImaging isDark id="a" goTo={{ ra: 9.9, dec: 69.1, name: 'M81' }} targetName={null} isAdmin otherBusy={false} usable recommendedLp={null} />);
    expect(html).toContain('Auto dew heater');
  });
});

describe('the dew heater in Setup and the arm card', () => {
  const defaults: DewHeaterConfig = { onMarginC: 3, offMarginC: 5, lookAheadMin: 45, minOnMin: 30, batteryFloorPercent: 15, offOnArmClose: true };
  const limits = {
    onMarginC: { min: 0, max: 8 }, offMarginC: { min: 1, max: 10 }, lookAheadMin: { min: 0, max: 120 }, minOnMin: { min: 5, max: 120 }, batteryFloorPercent: { min: 0, max: 50 },
  };
  const seed = (config: Partial<DewHeaterConfig>) => (client: QueryClient) =>
    client.setQueryData(DEW_HEATER_SETTINGS_KEY('a'), { config: { ...defaults, ...config }, defaults, limits } satisfies DewHeaterSettings);
  const panel = (config: Partial<DewHeaterConfig>, canEdit = true) => render(<DewHeaterPanel isDark id="a" canEdit={canEdit} />, seed(config));

  it('shows every number with its value under two headings, and not the arm-close setting', () => {
    const html = panel({ lookAheadMin: 60 });
    for (const text of ['Dew heater', 'When to heat', 'Limits', 'Heat when this close to dew', 'Stop when this far from dew', 'Look ahead', 'Least time on', 'Battery floor']) expect(html).toContain(text);
    expect(html).toMatch(/aria-label="Look ahead"[^>]*value="60"/);
    expect(html).not.toContain('when the arm closes');
  });

  it('lets a viewer read but not change, and offers the reset only when something differs', () => {
    expect(panel({ minOnMin: 60 }, false)).toContain('Only an admin can change these.');
    expect(panel({ minOnMin: 60 }, false)).not.toContain('Back to defaults');
    expect(panel({ minOnMin: 60 })).toContain('Back to defaults');
    expect(panel({})).toMatch(/<button[^>]*disabled=""[^>]*>Back to defaults/);
  });

  it('puts the arm-close setting with the heater switch, on by default', () => {
    const telemetry = { mount: { armClosed: false, eqMode: false, tracking: null, moveType: null }, settings: [{ key: 'heater_enable', value: false }] } as unknown as ScopeTelemetry;
    const label = 'Turn dew heater off when the arm closes';
    const armCloseSwitch = (markup: string) => markup.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? '';
    const ticked = render(<DewHeaterPanel isDark id="a" canEdit telemetry={telemetry} />, seed({}));
    expect(ticked).toContain(label);
    expect(armCloseSwitch(ticked)).toContain('aria-checked="true"');
    expect(armCloseSwitch(render(<DewHeaterPanel isDark id="a" canEdit telemetry={telemetry} />, seed({ offOnArmClose: false })))).toContain('aria-checked="false"');
    expect(armCloseSwitch(render(<DewHeaterPanel isDark id="a" canEdit={false} telemetry={telemetry} />, seed({})))).toContain('disabled=""');
    expect(render(<ArmPowerPanel isDark id="a" telemetry={telemetry} busy={false} canEdit />, seed({}))).not.toContain(label);
  });

  it('has the same text in every language, with no raw keys left', async () => {
    const telemetry = { mount: { armClosed: false, eqMode: false, tracking: null, moveType: null }, settings: [] } as unknown as ScopeTelemetry;
    for (const lang of ['de', 'es', 'fr', 'nl', 'it', 'pl', 'pt']) {
      await loadLanguage(lang);
      const html = panel({}) + status({ enabled: true, phase: 'watching', marginC: 2, heaterOn: true, ownedByGuard: true, powerPercent: 75, reason: 'margin' })
        + status({ enabled: true, phase: 'watching', warning: 'noWeather' }) + render(<ArmPowerPanel isDark id="a" telemetry={telemetry} busy={false} canEdit />, seed({})) + render(<DewHeaterPanel isDark id="a" canEdit telemetry={telemetry} />, seed({}));
      expect(html, lang).not.toMatch(/telescopeControl\.[a-zA-Z]/);
      expect(html, lang).not.toContain('{{');
      expect(html, lang).not.toContain('Heat when this close to dew');
      expect(html, lang).not.toContain('Turn dew heater off when the arm closes');
    }
  });
});
