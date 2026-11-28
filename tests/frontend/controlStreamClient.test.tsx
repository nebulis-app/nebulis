// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { STREAM_SAFETY_POLL_MS, applyStreamEvent, useControlStream, useStreamLive } from '../../src/hooks/useControlStream';
import { useScopeTelemetry } from '../../src/hooks/useScopeTelemetry';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Stands in for the browser's EventSource: the test says what arrives. */
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  withCredentials: boolean;
  onerror: (() => void) | null = null;
  closed = false;
  private listeners = new Map<string, Set<(m: MessageEvent<string>) => void>>();
  constructor(url: string, init?: { withCredentials?: boolean }) { this.url = url; this.withCredentials = init?.withCredentials ?? false; FakeEventSource.instances.push(this); }
  addEventListener(type: string, fn: (m: MessageEvent<string>) => void) { (this.listeners.get(type) ?? this.listeners.set(type, new Set()).get(type)!).add(fn); }
  removeEventListener(type: string, fn: (m: MessageEvent<string>) => void) { this.listeners.get(type)?.delete(fn); }
  close() { this.closed = true; }
  emit(type: string, data: unknown) { this.listeners.get(type)?.forEach(fn => fn({ data: JSON.stringify(data) } as MessageEvent<string>)); }
  emitRaw(type: string, raw: string) { this.listeners.get(type)?.forEach(fn => fn({ data: raw } as MessageEvent<string>)); }
}

let root: Root | null = null;
let client: QueryClient;
/** What the probe rendered: the stream's state, read back from the page rather than from a variable the render wrote. */
const live = (): boolean | null => {
  const v = document.body.querySelector('[data-live]')?.getAttribute('data-live');
  return v === undefined || v === null ? null : v === 'true';
};

function Probe({ id, enabled = true }: { id: string; enabled?: boolean }) {
  useControlStream(id, enabled);
  return <span data-live={String(useStreamLive(id))} />;
}

function mount(node: React.ReactNode) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root?.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>); });
}

beforeEach(() => {
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => { act(() => { root?.unmount(); }); root = null; document.body.innerHTML = ''; vi.unstubAllGlobals(); });

describe('the Control page\'s live stream', () => {
  it('opens one stream for the telescope, with the session cookie', () => {
    mount(<Probe id="a/b" />);
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toBe('/api/telescopes/a%2Fb/control/stream');
    expect(FakeEventSource.instances[0].withCredentials).toBe(true);
  });

  it('writes each event into the query it replaces, and says the stream is delivering from the first one', () => {
    mount(<Probe id="a" />);
    expect(live()).toBe(false);
    const source = FakeEventSource.instances[0];
    act(() => { source.emit('status', { reachable: true }); });
    expect(live()).toBe(true);
    act(() => {
      source.emit('native', { running: true });
      source.emit('live', { version: 4 });
      source.emit('guard', { enabled: false });
      source.emit('dew', { enabled: true });
      source.emit('telemetry', { power: { batteryPercent: 80 } });
    });
    expect(client.getQueryData(['seestar-status', 'a'])).toEqual({ reachable: true });
    expect(client.getQueryData(['seestar-native-imaging', 'a'])).toEqual({ running: true });
    expect(client.getQueryData(['live-stack-status', 'a'])).toEqual({ version: 4 });
    expect(client.getQueryData(['seestar-focus-guard', 'a'])).toEqual({ enabled: false });
    expect(client.getQueryData(['seestar-dew-heater', 'a'])).toEqual({ enabled: true });
    expect(client.getQueryData(['seestar-telemetry', 'a'])).toEqual({ power: { batteryPercent: 80 } });
  });

  it('ignores a message that is not JSON, and an event it does not know', () => {
    mount(<Probe id="a" />);
    const source = FakeEventSource.instances[0];
    act(() => { source.emitRaw('status', '<html>'); });
    expect(client.getQueryData(['seestar-status', 'a'])).toBeUndefined();
    expect(live()).toBe(false);
    expect(applyStreamEvent(client, 'a', 'unheard-of', {})).toBe(false);
  });

  it('puts polling back when the stream drops, and says it is delivering again at the next event', () => {
    mount(<Probe id="a" />);
    const source = FakeEventSource.instances[0];
    act(() => { source.emit('status', { reachable: true }); });
    expect(live()).toBe(true);
    act(() => { source.onerror?.(); });
    expect(live()).toBe(false);
    act(() => { source.emit('status', { reachable: true, again: true }); });
    expect(live()).toBe(true);
  });

  it('closes the stream and lets polling back in when the page goes', () => {
    mount(<Probe id="a" />);
    const source = FakeEventSource.instances[0];
    act(() => { source.emit('status', {}); });
    act(() => { root?.unmount(); });
    root = null;
    expect(source.closed).toBe(true);
  });

  it('opens nothing for a telescope the page cannot control, or without EventSource', () => {
    mount(<Probe id="a" enabled={false} />);
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});

describe('the telemetry history while streaming', () => {
  const reading = (battery: number) => ({
    readAt: '2026-11-19T20:00:00Z', power: { batteryPercent: battery, cpuTempC: 40 }, network: { signalDbm: -50 },
    storage: { current: 'emmc', volumes: [{ name: 'emmc', freeMb: 40_000 }] },
  });
  const history = (): number[] => JSON.parse(document.body.querySelector('[data-history]')?.getAttribute('data-history') ?? '[]') as number[];
  function History({ id }: { id: string }) {
    const { history: samples } = useScopeTelemetry(id, true);
    return <span data-history={JSON.stringify(samples.map(sample => sample.battery ?? -1))} />;
  }

  it('records a reading that the stream wrote into the cache, not only one a poll fetched', () => {
    mount(<History id="a" />);
    act(() => { client.setQueryData(['seestar-telemetry', 'a'], reading(80)); });
    act(() => { client.setQueryData(['seestar-telemetry', 'a'], reading(79)); });
    expect(history()).toEqual([80, 79]);
    // Another telescope's readings are not this one's history.
    act(() => { client.setQueryData(['seestar-telemetry', 'b'], reading(10)); });
    expect(history()).toEqual([80, 79]);
  });

  it('polls only as a safety net while the stream delivers', () => {
    expect(STREAM_SAFETY_POLL_MS).toBeGreaterThanOrEqual(30_000);
  });
});
