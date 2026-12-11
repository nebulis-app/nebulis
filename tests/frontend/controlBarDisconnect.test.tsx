// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { ControlBar } from '../../src/components/telescopeControl/ControlBar';
import type { SeestarStatus } from '../../src/lib/api/seestarControl';

beforeAll(async () => { await i18n.changeLanguage('en'); });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const dialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]');
const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name)!;
const click = (el: HTMLElement) => act(() => { el.click(); });

const status = {
  checkedAt: new Date().toISOString(), reachable: true, error: null, name: 'S50',
  mount: { connected: true, tracking: false, slewing: false, atPark: true, atHome: false, ra: null, dec: null },
  camera: { connected: true, state: null, temperatureC: null, gain: null, fanSpeed: null, dewHeaterOn: false },
  focuser: { connected: true, position: null, isMoving: false },
  filterWheel: { connected: true, position: null, names: [] },
  limits: { camera: null, focuserMax: null, axisMaxRate: null, dewHeaterSupported: true },
} as SeestarStatus;

function bar(props: Partial<ComponentProps<typeof ControlBar>> = {}) {
  const onDisconnect = vi.fn();
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root!.render(
    <ThemeProvider>
      <ControlBar name="S50" status={status} target={undefined} canControl busy={false} stopping={false} onConnect={() => {}} onDisconnect={onDisconnect} onStop={() => {}} {...props} />
    </ThemeProvider>,
  ));
  return onDisconnect;
}

describe('Disconnect on the control bar', () => {
  it('is a button that says Disconnect, not only an icon', () => {
    bar();
    expect(button('Disconnect').textContent).toContain('Disconnect');
  });

  it('disconnects at once when the telescope is idle', () => {
    const onDisconnect = bar();
    click(button('Disconnect'));
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });

  it('asks first while the telescope is working, and does nothing on Cancel', () => {
    const onDisconnect = bar({ confirmDisconnect: true });
    click(button('Disconnect'));
    expect(onDisconnect).not.toHaveBeenCalled();
    click(button('Cancel', dialog()!));
    expect(onDisconnect).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('disconnects once the question is answered', () => {
    const onDisconnect = bar({ confirmDisconnect: true });
    click(button('Disconnect'));
    click(button('Disconnect', dialog()!));
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });
});

describe('the bar after Disconnect', () => {
  // The server answers a released telescope as reachable (nothing asked it) with the mount not connected.
  const released = { ...status, mount: { ...status.mount, connected: false } } as SeestarStatus;

  it('never says Connected', () => {
    bar({ status: released, lastHeardMs: Date.now() });
    expect(document.querySelector('[data-link]')).toBeNull();
    expect(document.body.textContent).toContain('Not connected');
  });

  it('still shows the live badge while connected', () => {
    bar({ lastHeardMs: Date.now() });
    expect(document.querySelector('[data-link="live"]')).not.toBeNull();
  });
});

describe('commands on the control bar', () => {
  const offline = { ...status, mount: { ...status.mount, connected: false } } as SeestarStatus;

  it('offers Connect and Stop all', () => {
    bar({ status: offline });
    expect(button('Connect')).toBeTruthy();
    expect(button('Stop all')).toBeTruthy();
  });

  // The connection key screen: the telescope refuses every command until the key is uploaded.
  it('leaves them out while neither can work', () => {
    bar({ status: offline, commands: false });
    expect(button('Connect')).toBeUndefined();
    expect(button('Stop all')).toBeUndefined();
  });
});

describe('a telescope that cannot be reached', () => {
  const unreachable = { ...status, reachable: false, mount: { ...status.mount, connected: false } } as SeestarStatus;

  it('offers an admin Try again', () => {
    const onConnect = vi.fn();
    bar({ status: unreachable, canControl: false, canRetry: true, onConnect });
    click(button('Try again'));
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('keeps it off for someone who may not control the telescope', () => {
    bar({ status: unreachable, canControl: false, canRetry: false });
    expect(button('Try again').disabled).toBe(true);
  });
});
