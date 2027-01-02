// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { TonightsPlan } from '../../src/components/telescopeControl/TonightsPlan';
import { planProgress } from '../../src/lib/planProgress';
import type { TelescopePlanTargetView } from '../../src/lib/api/planRun';
import type { PlannedSession } from '../../src/lib/api/plannedSessions';

beforeAll(async () => { await i18n.changeLanguage('en'); });

const target = (index: number, name: string, status: TelescopePlanTargetView['status'], startMinute: number | null = null): TelescopePlanTargetView => ({
  index, name, objectId: null, status, firmwareState: null, lightPollutionFilter: false, startMinute, durationMinutes: 60,
  stackedFrames: null, integrationSeconds: null, altitudeNow: null, rising: null,
});

describe('planProgress', () => {
  it('says which target of how many, and what is next', () => {
    const p = planProgress({ targets: [target(0, 'M31', 'done'), target(1, 'M42', 'now'), target(2, 'M45', 'next', 22 * 60 + 40), target(3, 'M81', 'next', 23 * 60 + 40)] });
    expect(p).toEqual({ current: 2, total: 4, next: { name: 'M45', startMinute: 22 * 60 + 40 } });
  });
  it('does not count skipped targets, and skips them when naming the next', () => {
    const p = planProgress({ targets: [target(0, 'M31', 'now'), target(1, 'M42', 'skipped'), target(2, 'M45', 'next', 100)] });
    expect(p).toEqual({ current: 1, total: 2, next: { name: 'M45', startMinute: 100 } });
  });
  it('has no next on the last target', () => {
    expect(planProgress({ targets: [target(0, 'M31', 'done'), target(1, 'M42', 'now')] })?.next).toBeNull();
  });
  it('is null when no target is working, and for no plan', () => {
    expect(planProgress({ targets: [target(0, 'M31', 'next')] })).toBeNull();
    expect(planProgress(null)).toBeNull();
  });
});

const from = '2026-11-20T00:00:00.000Z';
const to = '2026-11-20T12:00:00.000Z';
const block = (id: number, objectName: string, startTime: string, endTime: string, skipped = 0): PlannedSession => ({
  id, objectId: objectName, objectName, ra: 1, dec: 1, startTime, endTime, notes: '', framingSetup: null, skipped, createdAt: from, updatedAt: from,
});

function render(opts: { isAdmin: boolean; firmware: unknown; sessions?: PlannedSession[] }): string {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['telescope-plan', 'a'], opts.firmware);
  client.setQueryData(['control-night-window'], { timelineStart: from, timelineEnd: to, nightStart: from, nightEnd: to, observerTimezone: 'America/Chicago', targets: [] });
  client.setQueryData(['planned-sessions', from, to], opts.sessions ?? []);
  return renderToStaticMarkup(
    <ThemeProvider><QueryClientProvider client={client}><MemoryRouter>
      <TonightsPlan isDark isAdmin={opts.isAdmin} telescopeId="a" keyPresent />
    </MemoryRouter></QueryClientProvider></ThemeProvider>,
  );
}

describe('the plan on the Control page', () => {
  const idle = { state: 'idle', plan: null };
  const sessions = [
    block(1, 'M31', '2026-11-20T02:00:00.000Z', '2026-11-20T04:00:00.000Z'),
    block(2, 'M42', '2026-11-20T04:00:00.000Z', '2026-11-20T06:00:00.000Z'),
    block(3, 'M81', '2026-11-20T06:00:00.000Z', '2026-11-20T07:00:00.000Z', 1),
  ];

  it('lists tonight\'s blocks and offers to send them, leaving out a skipped one', () => {
    const html = render({ isAdmin: true, firmware: idle, sessions });
    expect(html).toContain('Tonight&#x27;s plan');
    expect(html).toContain('2 blocks are ready to send to the telescope.');
    expect(html).toContain('M31');
    expect(html).toContain('M42');
    expect(html).not.toContain('M81');
    expect(html).toContain('Send to telescope');
  });

  it('shows the blocks but no send button to someone who cannot control the telescope', () => {
    const html = render({ isAdmin: false, firmware: idle, sessions });
    expect(html).toContain('M31');
    expect(html).not.toContain('Send to telescope');
  });

  it('says there is no plan, with the way to the Planner, when tonight has none', () => {
    const html = render({ isAdmin: true, firmware: idle, sessions: [] });
    expect(html).not.toContain('Send to telescope');
    expect(html).toContain('Open the Planner');
  });

  it('shows the running plan with where it is and what is next', () => {
    const view = { name: 'Night', date: '2026.11.19', autofocus: false, goHomeWhenDone: false, currentIndex: 1,
      targets: [target(0, 'M31', 'done', 120), target(1, 'M42', 'now', 240), target(2, 'M45', 'next', 22 * 60 + 40)] };
    const html = render({ isAdmin: true, firmware: { state: 'working', plan: {}, view }, sessions });
    expect(html).toContain('Target 2 of 3');
    expect(html).toMatch(/Next: M45 at 10:40\s?PM/);
    expect(html).not.toContain('Send to telescope');
  });
});

describe('the send dialog while the telescope starts the plan', () => {
  it('stays open, so it can say the plan was sent', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
    client.setQueryData(['telescope-plan', 'a'], { state: 'idle', plan: null });
    client.setQueryData(['control-night-window'], { timelineStart: from, timelineEnd: to, nightStart: from, nightEnd: to, observerTimezone: 'America/Chicago', targets: [] });
    client.setQueryData(['planned-sessions', from, to], [block(1, 'M31', '2026-11-20T02:00:00.000Z', '2026-11-20T04:00:00.000Z')]);
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    act(() => root.render(
      <ThemeProvider><QueryClientProvider client={client}><MemoryRouter>
        <TonightsPlan isDark isAdmin telescopeId="a" keyPresent />
      </MemoryRouter></QueryClientProvider></ThemeProvider>,
    ));
    const send = [...host.querySelectorAll('button')].find(b => b.textContent === 'Send to telescope')!;
    act(() => send.click());
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => {
      client.setQueryData(['telescope-plan', 'a'], { state: 'working', plan: null, view: { targets: [target(0, 'M31', 'now')] } });
      await new Promise(r => setTimeout(r, 20));
    });
    expect(host.textContent).toContain('Stop');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    act(() => root.unmount());
    host.remove();
  });
});
