// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { ControlZoneNote } from '../../src/components/telescopeControl/ControlClock';
import { EventFeed } from '../../src/components/telescopeControl/ops/EventFeed';
import { ControlZoneContext } from '../../src/hooks/useControlClock';
import { formatClock } from '../../src/lib/formatLocale';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = '2027-01-02T10:50:00.000Z';
// Two zones half a day apart, so at least one always differs from whatever zone the test machine is in.
const FAR = ['Pacific/Kiritimati', 'Etc/GMT+12'].find(zone => formatClock(new Date(AT), zone) !== formatClock(new Date(AT)))!;

let root: Root | undefined;
const host = document.createElement('div');
const show = (zone: string, child: ReactElement) => act(() => {
  root ??= createRoot(host);
  root.render(<ThemeProvider><ControlZoneContext.Provider value={zone}>{child}</ControlZoneContext.Provider></ThemeProvider>);
});

beforeAll(async () => { await i18n.changeLanguage('en'); });
afterEach(() => { act(() => root?.unmount()); root = undefined; });

describe('the control center clock', () => {
  it('writes an event time in the site zone, not the device zone', () => {
    show(FAR, <EventFeed events={[{ at: AT, event: 'Stack', detail: null, state: 'start' } as never]} />);
    expect(host.querySelector('time')?.textContent).toBe(formatClock(new Date(AT), FAR));
  });

  it('names the zone only when it differs from the device', () => {
    show(Intl.DateTimeFormat().resolvedOptions().timeZone, <ControlZoneNote />);
    expect(host.textContent).toBe('');
    show(FAR, <ControlZoneNote />);
    expect(host.textContent).toMatch(/^Site time \(.+\)$/);
  });
});
