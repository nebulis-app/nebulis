// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n, { loadLanguage } from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import type { ScopeTelemetry } from '../../src/lib/api/seestarScope';
import { evaluateReadiness, issuesOf } from '../../src/lib/scopeReadiness';
import { TelemetryStrip } from '../../src/components/telescopeControl/ops/TelemetryStrip';
import { ReadinessBoard } from '../../src/components/telescopeControl/ops/ReadinessBoard';
import { PointingPanel } from '../../src/components/telescopeControl/ops/PointingPanel';
import { OpticsPanel } from '../../src/components/telescopeControl/ops/OpticsPanel';
import { HardwarePanel } from '../../src/components/telescopeControl/ops/HardwarePanel';
import { SystemPanel } from '../../src/components/telescopeControl/ops/SystemPanel';
import { EventFeed } from '../../src/components/telescopeControl/ops/EventFeed';
import { DewHeaterPanel } from '../../src/components/telescopeControl/ops/DewHeaterPanel';
import { SetupTab } from '../../src/components/telescopeControl/ops/SetupTab';
import { PowerStrip } from '../../src/components/telescopeControl/ops/PowerStrip';
import { ArmPowerPanel } from '../../src/components/telescopeControl/ops/ArmPowerPanel';
import { PolarAlignPanel } from '../../src/components/telescopeControl/ops/PolarAlignPanel';
import { ScopeSettingsPanel } from '../../src/components/telescopeControl/ops/ScopeSettingsPanel';
import { StoragePanel } from '../../src/components/telescopeControl/ops/StoragePanel';
import { rememberHeaterPower, storedHeaterPower } from '../../src/lib/scopeSettings';
import { KeyBanner, KeyManager } from '../../src/components/telescopeControl/ops/KeyManager';
import { KeyLanding } from '../../src/components/telescopeControl/ops/KeyLanding';
import { OpsTabs } from '../../src/components/telescopeControl/ops/OpsTabs';
import { AutofocusPanel } from '../../src/components/telescopeControl/ops/AutofocusPanel';
import { LogSettingsPanel } from '../../src/components/telescopeControl/ops/LogSettingsPanel';
import type { TelemetrySample } from '../../src/hooks/useScopeTelemetry';

// Render-level checks for the control center: every panel mounts with what a real S50 Pro on firmware 9.75 reports, shows its
// figures, and never leaks a raw translation key (which is what a missing string looks like on screen).
beforeAll(async () => {
  await i18n.changeLanguage('en');
});

const TELEMETRY: ScopeTelemetry = {
  readAt: '2026-10-31T18:35:33Z',
  device: { name: 'ASI AIR imager', model: 'Seestar S50 Pro', firmware: '9.75', system: 'SEESTAR_v1.12', focalLengthMm: 260, fNumber: 5, capabilities: ['dual_capture', 'wide_cam_af'] },
  power: { batteryPercent: 100, chargerStatus: 'Full', charging: true, cpuTempC: 39.8, batteryTempC: 25, batteryTempState: 'normal', overTemp: false },
  network: { signalDbm: -43, frequencyMhz: 5805, band: '5' },
  storage: { volumes: [{ name: 'emmc', state: 'mounted', totalMb: 106330, freeMb: 72236, usedPercent: 39 }], current: 'emmc', usbConnected: false },
  mount: { armClosed: true, eqMode: true, tracking: false, moveType: 'none' },
  pointing: { raHours: 21.477, decDeg: -90, altDeg: -36.1, azDeg: 0 },
  tilt: { x: 0.0104, y: -0.9897, z: 0.003, angleDeg: 89.82 },
  cameras: {
    main: { chipWidth: 2160, chipHeight: 3840, pixelSizeUm: 2.9, focalLengthMm: 260, fNumber: 5, debayer: 'GR', hotPixelCount: 16792, gain: 200 },
    wide: { chipWidth: 2160, chipHeight: 3840, pixelSizeUm: 1.6, focalLengthMm: 6, fNumber: 5, debayer: 'GR', hotPixelCount: 0, gain: 200 },
  },
  focusers: { main: { state: 'idle', position: 996, max: 2600 }, wide: { state: 'idle', position: 512, max: 1023 } },
  filterWheel: { names: ['dark', 'IRCUT', 'LP'], position: 2, exposureSec: [2, 2, 2] },
  solve: { state: 'complete', raHours: 2.888, decDeg: 60.547, fovShortDeg: 1.3476, fovLongDeg: 2.39443, focalLengthMm: 266.47, angleDeg: -178.3, stars: 75 },
  polar: { state: 'complete', totalDeg: 1.046, azimuthDeg: -0.733, altitudeDeg: -0.746, durationMs: 85178 },
  activity: { working: [], viewMode: 'none', viewState: 'cancel' },
  clock: { iso: '2026-10-31T18:35:39.000Z', timeZone: 'America/Chicago', driftSeconds: 5 },
  location: { latitude: 36.1, longitude: -97.9 },
  settings: [
    { key: 'alpaca_enable', value: true }, { key: 'auto_af', value: true }, { key: 'heater_enable', value: true },
    { key: 'stack.save_discrete_frame', value: false }, { key: 'beep_volume', value: 'close' },
    { key: 'preview.rtsp_quality', value: 'HighQuality' }, { key: 'sequence.park_mount', value: false }, { key: 'wifi_country', value: '' },
  ],
  events: [
    { at: '2026-10-31T18:30:00Z', event: 'AutoFocus', state: 'complete', detail: null },
    { at: '2026-10-31T18:29:00Z', event: 'PlateSolve', state: 'fail', detail: 'solve failed' },
  ],
};

const HISTORY: TelemetrySample[] = [100, 100, 99, 99, 98].map((battery, i) => ({ at: i * 60_000, battery, cpuTemp: 38 + i * 0.4, signal: -45 + i, freeGb: 70 }));
const SITE = { name: 'Home', latitude: 36.1, longitude: -97.9 };
const status = { reachable: true, mount: { connected: true } } as never;

function html(node: ReactElement, temperatureUnit: 'celsius' | 'fahrenheit' = 'celsius'): string {
  const client = new QueryClient();
  client.setQueryData(['settings'], { temperatureUnit });
  return renderToStaticMarkup(<ThemeProvider><QueryClientProvider client={client}>{node}</QueryClientProvider></ThemeProvider>);
}

/** A raw key shows up as dotted lowercase words starting with the namespace path. */
function expectNoRawKeys(markup: string): void {
  expect(markup).not.toMatch(/telescopeControl\.(ops|scope)\./);
}

describe('remembered scope choices', () => {
  it('shares the dew-heater power between the quick switch and Setup, clamped to 0-100', () => {
    rememberHeaterPower(55);
    expect(storedHeaterPower()).toBe(55);
    rememberHeaterPower(140);
    expect(storedHeaterPower()).toBe(100);
    rememberHeaterPower(-5);
    expect(storedHeaterPower()).toBe(0);
  });

  it('defaults the dew-heater power to 100 when nothing was saved, so the switch warms the heater', () => {
    localStorage.removeItem('nebulis_heater_power');
    expect(storedHeaterPower()).toBe(100);
  });
});

describe('control center panels', () => {
  const readiness = evaluateReadiness({ telemetry: TELEMETRY, status, keyPresent: true, site: SITE });

  it('shows the gauges with the real figures', () => {
    const markup = html(<TelemetryStrip isDark telemetry={TELEMETRY} history={HISTORY} verdict={readiness.verdict} issues={issuesOf(readiness.checks)} onOpenReadiness={() => undefined} />);
    for (const text of ['100%', '40°C', '-43 dBm', 'Excellent', 'Full', '5 GHz']) expect(markup).toContain(text);
    expect(markup).toContain('GB');
    expectNoRawKeys(markup);
  });

  it('fits the gauges into the narrow rail beside the picture, with the full figure for a screen reader', () => {
    const markup = html(<TelemetryStrip layout="rail" isDark telemetry={TELEMETRY} history={HISTORY} verdict={readiness.verdict} issues={issuesOf(readiness.checks)} onOpenReadiness={() => undefined} />);
    expect(markup).toContain('>100%<');
    expect(markup).toContain('>40°<');
    // The rail shows the Wi-Fi quality word; the dBm figure is in the label for a screen reader and the tooltip.
    expect(markup).toContain('>Excellent<');
    expect(markup).toContain('-43 dBm');
    expect(markup).toContain('>1<');
    expectNoRawKeys(markup);
  });

  it('shows temperatures in the unit chosen in Settings', () => {
    const strip = (unit: 'celsius' | 'fahrenheit') => html(<TelemetryStrip layout="rail" isDark telemetry={TELEMETRY} history={HISTORY} verdict={readiness.verdict} issues={issuesOf(readiness.checks)} onOpenReadiness={() => undefined} />, unit);
    expect(strip('celsius')).toContain('40°C');
    expect(strip('fahrenheit')).toContain('104°F');
    expect(strip('fahrenheit')).not.toContain('40°C');
  });

  it('shows the gauges while nothing has been read yet', () => {
    const markup = html(<TelemetryStrip isDark={false} telemetry={null} history={[]} verdict="unknown" issues={[]} onOpenReadiness={() => undefined} />);
    expect(markup).toContain('Battery');
    expectNoRawKeys(markup);
  });

  it('lists what to check, worst first, with a way on to Setup', () => {
    const markup = html(<ReadinessBoard isDark id="t1" siteName="Home" verdict={readiness.verdict} checks={readiness.checks} onSetup={() => undefined} />);
    expect(markup).toContain('1 to check');
    expect(markup).toContain('1.05°');
    expect(markup).toContain('Open Setup');
    // What passes is folded away behind a toggle, not listed beside the problems.
    expect(markup).not.toContain('Connection to the telescope');
    expectNoRawKeys(markup);
  });

  it('offers the fix beside a clock or a position that is off', () => {
    const off = evaluateReadiness({ telemetry: { ...TELEMETRY, clock: { ...TELEMETRY.clock, driftSeconds: 120 }, location: { latitude: 37.6, longitude: -97.9 } }, status, keyPresent: true, site: SITE });
    const markup = html(<ReadinessBoard isDark id="t1" siteName="Home" verdict={off.verdict} checks={off.checks} onSetup={() => undefined} />);
    for (const text of ['Sync clock', 'Send site location']) expect(markup).toContain(text);
    expect(markup).toMatch(/(167 km|104 mi) from Home/);
    expectNoRawKeys(markup);
  });

  it('folds to a single line when everything is fine', () => {
    const fine = evaluateReadiness({ telemetry: { ...TELEMETRY, mount: { ...TELEMETRY.mount, armClosed: false }, polar: { ...TELEMETRY.polar!, totalDeg: 0.2 } }, status, keyPresent: true, site: SITE });
    const markup = html(<ReadinessBoard isDark id="t1" siteName="Home" verdict={fine.verdict} checks={fine.checks} onSetup={() => undefined} />);
    expect(markup).toContain('Ready to image');
    expect(markup).toMatch(/Show \d+ passing checks/);
    expect(markup).not.toContain('Connection to the telescope');
  });

  it('draws pointing, optics, hardware, vitals and events', () => {
    const pointing = html(<PointingPanel isDark telemetry={TELEMETRY} />);
    for (const text of ['Azimuth', 'Altitude', '-36.1°', '21h']) expect(pointing).toContain(text);
    expectNoRawKeys(pointing);

    const optics = html(<OpticsPanel isDark id="t1" canEdit telemetry={TELEMETRY} />);
    for (const text of ['260 mm', '266.5 mm', '1.35° × 2.39°', '75']) expect(optics).toContain(text);
    expectNoRawKeys(optics);

    const hardware = html(<HardwarePanel isDark telemetry={TELEMETRY} />);
    for (const text of ['Seestar S50 Pro', '9.75', 'Main camera', 'Wide camera', '16,792', 'LP', 'dual capture']) expect(hardware).toContain(text);
    expectNoRawKeys(hardware);

    const system = html(<SystemPanel isDark telemetry={TELEMETRY} history={HISTORY} site={SITE} />);
    for (const text of ['Vital signs', 'America/Chicago', 'In sync', 'Matches', 'emmc']) expect(system).toContain(text);
    expectNoRawKeys(system);

    const events = html(<EventFeed events={TELEMETRY.events} />);
    for (const text of ['AutoFocus', 'PlateSolve', 'solve failed']) expect(events).toContain(text);
    expect(html(<EventFeed events={[]} />)).toContain('Nothing since Nebulis connected');
  });

  it('offers to free up space on the storage tile only to someone who may delete from the telescope', () => {
    const panel = (onFreeUpSpace?: () => void) => html(<SystemPanel isDark id="t" telemetry={TELEMETRY} history={HISTORY} site={SITE} onFreeUpSpace={onFreeUpSpace} />);
    expect(panel(() => {})).toContain('Free up space');
    expect(panel()).not.toContain('Free up space');
  });

  it('shows the Setup panels, with the scope\'s own last polar alignment on the target', () => {
    const arm = html(<ArmPowerPanel isDark id="t1" telemetry={TELEMETRY} busy={false} canEdit />);
    for (const text of ['Arm and mode', 'Closed', 'Open arm', 'Close arm', 'Close for a wedge (EQ mode)']) expect(arm).toContain(text);
    for (const text of ['Reboot', 'Shut down', 'Turn dew heater off when the arm closes']) expect(arm).not.toContain(text);
    expectNoRawKeys(arm);

    const heater = html(<DewHeaterPanel isDark id="t1" telemetry={TELEMETRY} canEdit />);
    for (const text of ['Dew heater', 'Turn dew heater off when the arm closes', 'role="switch"']) expect(heater).toContain(text);
    expect(heater).not.toContain('Power %');
    expectNoRawKeys(heater);

    const power = html(<PowerStrip isDark id="t1" busy={false} />);
    for (const text of ['Reboot', 'Shut down']) expect(power).toContain(text);
    expect(html(<PowerStrip isDark id="t1" busy />).match(/disabled=""/g)).toHaveLength(2);
    expectNoRawKeys(power);

    const polar = html(<PolarAlignPanel isDark id="t1" telemetry={TELEMETRY} busy={false} />);
    for (const text of ['Polar alignment', '1.05°', '-0.73°', '-0.75°', 'Start', 'Measure again']) expect(polar).toContain(text);
    expectNoRawKeys(polar);

    const settings = html(<ScopeSettingsPanel isDark id="t1" settings={TELEMETRY.settings} canEdit={false} defaultOpen />);
    for (const text of ['Autofocus after a go to', 'Save every frame', 'HighQuality', 'Read only here']) expect(settings).toContain(text);
    expect(settings).not.toContain('alpaca_enable');
    expectNoRawKeys(settings);
    // A viewer sees no switch; an admin gets one for the allowlisted settings.
    expect(settings).not.toContain('role="switch"');
    expect(html(<ScopeSettingsPanel isDark id="t1" settings={TELEMETRY.settings} canEdit defaultOpen />)).toContain('role="switch"');
  });

  it('keeps the telescope settings collapsed until asked, with only the heading and a button showing', () => {
    const closed = html(<ScopeSettingsPanel isDark id="t1" settings={TELEMETRY.settings} canEdit />);
    expect(closed).toContain('Telescope settings');
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain('Autofocus after a go to');
    expect(closed).not.toContain('role="switch"');
    expectNoRawKeys(closed);
    const open = html(<ScopeSettingsPanel isDark id="t1" settings={TELEMETRY.settings} canEdit defaultOpen />);
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain('Autofocus after a go to');
  });

  it('shows the session log settings in Setup: what it records and how long it is kept, and not the list of sessions', () => {
    const markup = html(<LogSettingsPanel isDark id="t1" canEdit />);
    for (const text of ['Session log', 'every 15 seconds', 'Keep logs for', 'Older finished sessions are deleted automatically.', 'on the History tab']) expect(markup).toContain(text);
    // Recording by hand is switched on from History, so this card does not tell anyone to do it here.
    expect(markup).not.toContain('Record now');
    expect(markup).not.toContain('Switch recording on');
    expectNoRawKeys(markup);
    // A viewer can read the choice but not change it.
    expect(html(<LogSettingsPanel isDark id="t1" canEdit={false} />)).toContain('disabled=""');
  });

  it('shows autofocus after a go to in Setup, as one setting for every telescope', () => {
    const markup = html(<AutofocusPanel isDark canEdit />);
    for (const text of ['Autofocus after going to a target', 'Applies to every telescope, not only this one.']) expect(markup).toContain(text);
    expect(markup).toContain('role="switch"');
    expectNoRawKeys(markup);
    // A viewer can read the choice but not change it.
    const viewer = html(<AutofocusPanel isDark canEdit={false} />);
    expect(viewer).toContain('disabled=""');
    expect(viewer).toContain('Only an admin can change this.');
    // It sits with the other focus cards, under Alignment and focus.
    const tab = html(<SetupTab isDark id="t1" paneKey="" compact={false} telemetry={TELEMETRY} busy={false} canEdit settingsEditable noTelemetry={<p>none</p>} readiness={null} />);
    const start = tab.indexOf('>Alignment and focus</h2>');
    expect(tab.indexOf('Autofocus after going to a target')).toBeGreaterThan(start);
    expect(tab.indexOf('Autofocus after going to a target')).toBeLessThan(tab.indexOf('>Storage and settings</h2>'));
  });

  it('asks for the key, and has the three tabs', () => {
    expect(html(<KeyBanner isDark onSetup={() => undefined} />)).toContain('Some features need the Seestar connection key.');
    const manager = html(<KeyManager isDark />);
    expect(manager).toContain('Choose the Seestar app file');
    expectNoRawKeys(manager);
    const tabs = html(<OpsTabs active="instruments" onChange={() => undefined} />);
    for (const text of ['Operate', 'Instruments', 'Setup']) expect(tabs).toContain(text);
    expect(tabs).toContain('aria-selected="true"');
  });

  it('shows the key landing as two steps with no way to skip it', () => {
    const landing = html(<KeyLanding isDark />);
    expectNoRawKeys(landing);
    // The Seestar refuses unsigned commands, so Operate cannot be used without the key.
    expect(landing).not.toContain('Continue without it');
    expect(landing.match(/<li\b/g)).toHaveLength(2);
    expect(landing).toContain('<strong');
    expect(landing).toContain('aria-label="Why is a key needed?"');
    // One filled primary per view: the upload. Opening ZWO's page is the quiet amber button.
    expect(landing.match(/bg-action /g)).toHaveLength(1);
    // Each step is drawn, and why a key is needed is said without opening anything.
    expect(landing.match(/<svg viewBox="0 0 320 130"/g)).toHaveLength(2);
    expect(landing).toContain('only takes commands signed with a key');
  });

  it('offers a second download source under the ZWO one, and says it is third-party', () => {
    const landing = html(<KeyLanding isDark />);
    expect(landing).toContain('href="https://apkpure.net/seestar/com.zwo.seestar/"');
    expect(landing).toContain('third-party site');
    expect(landing.indexOf('apkpure.net')).toBeGreaterThan(-1);
    // ZWO stays the button; the mirror is only a text link.
    expect(landing).toContain('rel="noopener noreferrer"');
    expect(landing.match(/bg-action /g)).toHaveLength(1);
  });

  it('renders in every language without a raw key', async () => {
    for (const lang of ['de', 'es', 'fr', 'nl', 'it', 'pl', 'pt']) {
      await loadLanguage(lang);
      const markup = [
        html(<ReadinessBoard isDark id="t1" siteName="Home" verdict={readiness.verdict} checks={readiness.checks} onSetup={() => undefined} />),
        html(<TelemetryStrip isDark telemetry={TELEMETRY} history={HISTORY} verdict={readiness.verdict} issues={issuesOf(readiness.checks)} onOpenReadiness={() => undefined} />),
        html(<TelemetryStrip layout="rail" isDark telemetry={TELEMETRY} history={HISTORY} verdict={readiness.verdict} issues={issuesOf(readiness.checks)} onOpenReadiness={() => undefined} />),
        html(<PointingPanel isDark telemetry={TELEMETRY} />),
        html(<HardwarePanel isDark telemetry={TELEMETRY} />),
        html(<ScopeSettingsPanel isDark id="t1" settings={TELEMETRY.settings} canEdit={false} />),
        html(<ScopeSettingsPanel isDark id="t1" settings={TELEMETRY.settings} canEdit={false} defaultOpen />),
        html(<StoragePanel isDark id="t1" canEdit />),
        html(<LogSettingsPanel isDark id="t1" canEdit />),
        html(<AutofocusPanel isDark canEdit />),
        html(<KeyLanding isDark />),
      ].join('\n');
      expectNoRawKeys(markup);
      expect(markup).not.toContain('Open Setup');
    }
    await i18n.changeLanguage('en');
  });
});

describe('the Setup tab layout', () => {
  const setup = (over: Partial<Parameters<typeof SetupTab>[0]> = {}) => html(
    <SetupTab isDark id="t1" paneKey="" compact={false} telemetry={TELEMETRY} busy={false} canEdit settingsEditable noTelemetry={<p>none</p>} readiness={null} {...over} />,
  );

  it('groups the cards under four headings, with the power strip last', () => {
    const markup = setup();
    const at = ['Telescope', 'Alignment and focus', 'Storage and settings', 'Power'].map(h => markup.indexOf(`>${h}</h2>`));
    expect(at.every(i => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(markup.indexOf('Reboot')).toBeGreaterThan(at[3]);
    // The storage section holds Storage and the Session log settings, then the connection key and the telescope's own settings.
    const order = ['Storage</h2>', 'Session log', 'Seestar connection key', 'Telescope settings'].map(text => markup.indexOf(text, at[2]));
    expect(order.every(i => i > at[2])).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expectNoRawKeys(markup);
    // A list of rows that are not terms and definitions is not a definition list.
    expect(markup).not.toMatch(/<dl[^>]*><div[^>]*><div/);
  });

  it('has no jump bar, and keeps one column in a side-by-side pane with ids scoped to it, so two panes never share one', () => {
    const wide = setup();
    expect(wide).not.toContain('<nav');
    expect(wide).toContain('xl:grid-cols-2');
    expect(wide).toContain('id="setup-telescope"');
    const pane = setup({ compact: true, paneKey: '-b' });
    expect(pane).not.toContain('xl:grid-cols-2');
    expect(pane).toContain('id="setup-telescope-b"');
    expect(pane).not.toContain('id="setup-telescope"');
  });

  it('says once why the buttons wait while the telescope is busy, and not otherwise', () => {
    const busy = setup({ busy: true });
    expect(busy).toContain('Locked while capturing');
    expect(busy.match(/Locked while capturing/g)).toHaveLength(1);
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Reboot/);
    expect(setup()).not.toContain('Locked while capturing');
  });

  it('shows what is there when the telescope has not answered', () => {
    const markup = setup({ telemetry: null });
    expect(markup).toContain('none');
    expect(markup).toContain('Auto refocus');
    expect(markup).not.toContain('Reboot');
  });
});
