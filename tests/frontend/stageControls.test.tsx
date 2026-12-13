// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n, { loadLanguage } from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import type { SeestarStatus } from '../../src/lib/api/seestarControl';
import { QuickControls } from '../../src/components/telescopeControl/QuickControls';
import { StageRail } from '../../src/components/telescopeControl/StageRail';
import { SkyLauncher } from '../../src/components/telescopeControl/SkyLauncher';
import { SkyViewModal } from '../../src/components/telescopeControl/SkyViewModal';
import { CapturePanel } from '../../src/components/telescopeControl/CapturePanel';
import { TonightsPlan } from '../../src/components/telescopeControl/TonightsPlan';
import { NativeImaging } from '../../src/components/telescopeControl/NativeImaging';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

const status: SeestarStatus = {
  checkedAt: '2026-10-31T01:00:00Z', reachable: true, error: null, name: 'Garden',
  mount: { connected: true, tracking: true, slewing: false, atPark: false, atHome: false, ra: 5.5, dec: -5.4 },
  camera: { connected: true, state: 0, temperatureC: 27.8, gain: 120, fanSpeed: null, dewHeaterOn: true },
  focuser: { connected: true, position: 996, isMoving: false },
  filterWheel: { connected: true, position: 1, names: ['IRCUT', 'LP'] },
  limits: { camera: { width: 1080, height: 1920, gainMin: 0, gainMax: 300, exposureMinS: 0.001, exposureMaxS: 60 }, focuserMax: 2600, axisMaxRate: { primary: 6, secondary: 6 }, dewHeaterSupported: true },
};

function render(node: ReactElement): string {
  return renderToStaticMarkup(
    <ThemeProvider><QueryClientProvider client={new QueryClient()}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider></ThemeProvider>,
  );
}

const quick = (over: Partial<Parameters<typeof QuickControls>[0]> = {}) => render(
  <QuickControls isDark id="a" status={status} telemetry={null} disabled={false} run={() => {}} {...over} />,
);

describe('quick controls beside the picture', () => {
  it('shows the filter wheel with the current filter pressed', () => {
    const html = quick();
    expect(html).toMatch(/aria-pressed="true"[^>]*>LP</);
    // The firmware calls it IRCUT; the page writes it the way people say it.
    expect(html).toMatch(/aria-pressed="false"[^>]*>IR cut</);
  });

  it('shows the dew heater state and the gain', () => {
    const html = quick();
    expect(html).toContain('Dew heater');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('120');
  });

  it('cannot switch the heater without a control-channel connection', () => {
    expect(quick()).toMatch(/role="switch"[^>]*disabled=""/);
  });

  it('leaves focus to the rail, so it is not on the page twice', () => {
    const html = quick();
    expect(html).not.toContain('996');
    expect(html).not.toContain('Autofocus');
  });

  it('leaves out the rows the telescope cannot do', () => {
    const html = quick({ status: { ...status, filterWheel: { connected: false, position: null, names: [] }, limits: { ...status.limits, dewHeaterSupported: false }, camera: { ...status.camera, dewHeaterOn: null } } });
    expect(html).not.toContain('Filter');
    expect(html).not.toContain('Dew heater');
  });
});

describe('the rail beside the picture', () => {
  it('lists the three tools, closed, around the picture', () => {
    const html = render(<StageRail isDark id="a" status={status} disabled={false} run={() => {}}><p>PICTURE</p></StageRail>);
    for (const name of ['Move', 'Focus', 'Camera']) expect(html).toContain(name);
    expect(html).toContain('PICTURE');
    expect(html).not.toContain('role="dialog"');
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(3);
  });

  it('puts the gauges given to it at the foot of the rail', () => {
    const html = render(<StageRail isDark id="a" status={status} disabled={false} run={() => {}} footer={<p>GAUGES</p>}><p>PICTURE</p></StageRail>);
    expect(html).toContain('GAUGES');
  });

  it('has no rail, and so no gauges, while the telescope cannot be reached', () => {
    const html = render(<StageRail isDark id="a" status={null} disabled={false} run={() => {}} footer={<p>GAUGES</p>}><p>PICTURE</p></StageRail>);
    expect(html).toContain('PICTURE');
    expect(html).not.toContain('GAUGES');
    expect(html).not.toContain('role="toolbar"');
  });
});

describe('the sky view window', () => {
  const sky = () => render(
    <SkyViewModal
      isDark
      site={{ name: 'Backyard', latitude: 41.5, longitude: -93.6 }}
      target={null}
      scope={{ ra: 5.58, dec: -5.39, fovW: 2.45, fovH: 1.38, portrait: true }}
      onClose={() => {}}
      onUseTarget={() => {}}
    />,
  );

  it('has one action for the frame, Go to, and a Center frame button', () => {
    const html = sky();
    expect(html).toContain('Go to');
    expect(html).toContain('Center frame');
    for (const old of ['Use field', 'Use center', 'Use selected', 'Center field']) expect(html).not.toContain(old);
  });

  it('keeps Go to off until there is a frame or a view to send', () => {
    expect(sky()).toMatch(/<button[^>]*disabled=""[^>]*>Go to</);
  });
});

describe('the Sky tab', () => {
  afterEach(() => localStorage.removeItem('nebulis_sky_view_ack'));

  it('explains the sky view and asks for a click before offering to launch it', () => {
    const html = render(<SkyLauncher isDark onLaunch={() => {}} />);
    expect(html).toContain('Stellarium Web');
    expect(html).toContain('downloads it from Stellarium');
    expect(html).toContain('Got it');
    expect(html).not.toContain('Launch sky view');
    expect(html).toContain('href="https://stellarium-web.org"');
  });

  it('goes straight to the launch button once this browser has read it, and keeps the credit', () => {
    localStorage.setItem('nebulis_sky_view_ack', '1');
    const html = render(<SkyLauncher isDark onLaunch={() => {}} />);
    expect(html).toContain('Launch sky view');
    expect(html).not.toContain('Got it');
    expect(html).not.toContain('downloads it from Stellarium');
    expect(html).toContain('Powered by Stellarium Web');
    expect(html).toContain('How this works');
  });
});

describe('the mission card and the rail in every language', () => {
  it.each(['en', 'de', 'es', 'fr', 'nl', 'it', 'pl', 'pt'])('leaves no key showing in %s', async lang => {
    await loadLanguage(lang);
    const html = render(
      <>
        <CapturePanel isDark id="a" capture={null} targetName="M45" goTo={null} usable focuserUsable isAdmin aim={<p>AIM</p>} planRun={null} />
        <TonightsPlan isDark planRun={null} isAdmin telescopeId="a" keyPresent />
        <NativeImaging isDark id="a" goTo={null} targetName="M45" isAdmin otherBusy={false} />
        <QuickControls isDark id="a" status={status} telemetry={null} disabled={false} run={() => {}} />
        <StageRail isDark id="a" status={status} disabled={false} run={() => {}}><p>PICTURE</p></StageRail>
        <SkyLauncher isDark onLaunch={() => {}} />
      </>,
    );
    expect(html).not.toMatch(/telescopeControl\.[a-zA-Z]/);
    await i18n.changeLanguage('en');
  });
});
