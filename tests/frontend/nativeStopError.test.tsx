// @vitest-environment jsdom
/** A stop that fails says so. Before, the button only came back and the telescope went on imaging. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { NativeImaging } from '../../src/components/telescopeControl/NativeImaging';
import { NATIVE_IMAGING_KEY } from '../../src/components/telescopeControl/ops/helpers';
import type { NativeImagingState } from '../../src/lib/api/seestarControl';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MESSAGE = 'The telescope accepted the stop but is still imaging. Press Stop All, or stop it in the Seestar app.';
const run = (startedAt: string, stacked = true): NativeImagingState => ({
  running: true, phase: stacked ? 'stacking' : 'live', message: null, target: 'M42', exposureS: 10, startedAt, endedAt: null,
  watch: null, stack: stacked ? { stacked: 5, dropped: 0 } : null, planet: null,
});

let root: Root;
let client: QueryClient;
beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => {
  // Only the stop is answered; every other request stays open, so the state set below is what shows.
  vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => init?.method === 'POST'
    ? Promise.resolve(new Response(JSON.stringify({ ok: false, data: null, error: { code: 'STILL_IMAGING', message: MESSAGE } }), { status: 409, headers: { 'Content-Type': 'application/json' } }))
    : new Promise(() => {})));
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

async function show(state: NativeImagingState, unreachable = false) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(NATIVE_IMAGING_KEY('a'), state);
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(
      <ThemeProvider><QueryClientProvider client={client}><MemoryRouter>
        <NativeImaging isDark id="a" goTo={null} targetName={null} isAdmin otherBusy={false} usable recommendedLp={null} unreachable={unreachable} />
      </MemoryRouter></QueryClientProvider></ThemeProvider>,
    );
  });
}
const press = (name: string) => act(async () => {
  [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!.click();
  await new Promise(r => setTimeout(r, 30));
});
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map(e => e.textContent).join(' ');

it('says that imaging may not have stopped, and why', async () => {
  await show(run('2026-12-28T01:00:00Z'));
  await press('Stop imaging');
  expect(alerts()).toContain(`Imaging may not have stopped. ${MESSAGE}`);
});

it('does not carry the message over to the next run', async () => {
  await show(run('2026-12-28T01:00:00Z'));
  await press('Stop imaging');
  await act(async () => { client.setQueryData(NATIVE_IMAGING_KEY('a'), run('2026-12-28T03:00:00Z')); await new Promise(r => setTimeout(r, 30)); });
  expect(client.getQueryData<NativeImagingState>(NATIVE_IMAGING_KEY('a'))?.startedAt).toBe('2026-12-28T03:00:00Z');
  expect(alerts()).not.toContain('may not have stopped');
});

it('says so for a Moon, Sun or planet view too', async () => {
  await show(run('2026-12-28T01:00:00Z', false));
  await press(i18n.t('telescopeControl.mission.native.solar.leave', { ns: 'settings' }));
  expect(alerts()).toContain('Imaging may not have stopped.');
});

it('does not claim a run is stacking once the telescope stops answering', async () => {
  await show(run('2026-12-28T01:00:00Z'), true);
  expect(document.body.textContent).toContain(i18n.t('telescopeControl.status.unreachable', { ns: 'settings' }));
  expect(document.body.textContent).not.toContain('Stacking');
});
