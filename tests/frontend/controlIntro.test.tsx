// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { ControlIntro } from '../../src/components/telescopeControl/ControlIntro';

const api = vi.hoisted(() => ({ getControlIntroSeen: vi.fn(), setControlIntroSeen: vi.fn() }));
const gate = vi.hoisted(() => ({ settled: true, tour: false }));
vi.mock('../../src/lib/api/auth', () => api);
vi.mock('../../src/contexts/WhatsNewGateContext', () => ({ useWhatsNewGate: () => ({ settled: gate.settled }) }));
vi.mock('../../src/components/tour/TourProvider', () => ({ useTour: () => ({ active: gate.tour }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => {
  document.body.innerHTML = '';
  gate.settled = true;
  gate.tour = false;
  api.getControlIntroSeen.mockReset().mockResolvedValue({ seenAt: null });
  api.setControlIntroSeen.mockReset().mockResolvedValue({ seenAt: '2026-11-27T23:31:00.000Z' });
});

const flush = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });

async function mount() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => { createRoot(host).render(<ThemeProvider><QueryClientProvider client={client}><ControlIntro /></QueryClientProvider></ThemeProvider>); });
  await flush();
}

const dialog = () => document.body.querySelector('[role="dialog"]');
const button = (name: string) => [...document.body.querySelectorAll('button')].find(b => b.textContent === name || b.getAttribute('aria-label') === name)!;

describe('ControlIntro', () => {
  it('opens on a first visit and says what it works with and where to send bugs', async () => {
    await mount();
    const text = dialog()?.textContent ?? '';
    expect(text).toContain('every Seestar model');
    expect(text).toContain('firmware 7.18 or later');
    expect(text).toContain('native controls');
    expect(document.body.querySelector('a[href="https://github.com/nebulis-app/nebulis/issues/new/choose"]')).not.toBeNull();
  });

  it('records it once when closed, and the About button reopens it without saving again', async () => {
    await mount();
    await act(async () => { button('Got it').click(); });
    expect(dialog()).toBeNull();
    expect(api.setControlIntroSeen).toHaveBeenCalledTimes(1);
    act(() => { button('About Control').click(); });
    expect(dialog()).not.toBeNull();
    await act(async () => { button('Close').click(); });
    expect(dialog()).toBeNull();
    expect(api.setControlIntroSeen).toHaveBeenCalledTimes(1);
  });

  it('stays closed once seen', async () => {
    api.getControlIntroSeen.mockResolvedValue({ seenAt: '2026-11-01T00:00:00.000Z' });
    await mount();
    expect(dialog()).toBeNull();
  });

  it('shows nothing when the flag cannot be read', async () => {
    api.getControlIntroSeen.mockRejectedValue(new Error('offline'));
    await mount();
    expect(dialog()).toBeNull();
  });

  it('waits for the What\'s New popup and the tour', async () => {
    gate.settled = false;
    await mount();
    expect(dialog()).toBeNull();
    document.body.innerHTML = '';
    gate.settled = true;
    gate.tour = true;
    await mount();
    expect(dialog()).toBeNull();
  });

  it('still closes when saving fails', async () => {
    api.setControlIntroSeen.mockRejectedValue(new Error('offline'));
    await mount();
    await act(async () => { button('Got it').click(); });
    expect(dialog()).toBeNull();
  });
});
