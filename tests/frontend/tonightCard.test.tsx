// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { TonightCard } from '../../src/components/telescopeControl/TonightCard';
import type { PlannedSession } from '../../src/lib/api/plannedSessions';
import { runAs24HourBrowser } from './helpers/clock';

runAs24HourBrowser();

beforeAll(async () => { await i18n.changeLanguage('en'); });

const from = '2026-11-20T00:00:00.000Z';
const to = '2026-11-20T12:00:00.000Z';
const block = (id: number, objectName: string, start: string, end: string): PlannedSession => ({
  id, objectId: objectName, objectName, ra: 1, dec: 1, startTime: start, endTime: end, notes: '', framingSetup: null, skipped: 0, createdAt: from, updatedAt: from,
});
const target = (id: string, altNow: number) => ({
  id, name: id, type: 'Galaxy', ra: 1, dec: 1, altNow, azNow: 100, maxAlt: 80, maxAltTime: null, risesAt: null, setsAt: null,
  isInWishlist: false, isAlreadyImaged: false, magnitude: 8, majorAxisArcmin: 20, constellation: 'X', commonNames: [], bestTonightScore: 0.5,
});

function render(sessions: PlannedSession[], targets: unknown[], readAt = Date.parse('2026-11-20T01:00:00Z')): string {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['control-night-window'], { timelineStart: from, timelineEnd: to, nightStart: from, nightEnd: to, observerTimezone: 'America/Chicago', targets: [] });
  client.setQueryData(['planned-sessions', from, to], sessions, { updatedAt: readAt });
  client.setQueryData(['control-best-now', 30], { locationSet: true, targets, nightStart: from, nightEnd: to }, { updatedAt: readAt });
  return renderToStaticMarkup(
    <ThemeProvider><QueryClientProvider client={client}><MemoryRouter>
      <TonightCard isDark timeZone="America/Chicago" onPick={() => {}} />
    </MemoryRouter></QueryClientProvider></ThemeProvider>,
  );
}

describe('TonightCard', () => {
  it('says what is planned and when the first block starts, counting only blocks still to come', () => {
    const html = render([
      block(1, 'M1', '2026-11-20T00:10:00.000Z', '2026-11-20T00:40:00.000Z'),
      block(2, 'M31', '2026-11-20T02:00:00.000Z', '2026-11-20T04:00:00.000Z'),
      block(3, 'M42', '2026-11-20T04:00:00.000Z', '2026-11-20T06:00:00.000Z'),
    ], []);
    expect(html).toContain('2 blocks planned, first M31 at 20:00');
  });
  it('says nothing is planned, with the way to the Planner', () => {
    const html = render([], []);
    expect(html).toContain('Nothing planned for tonight.');
    expect(html).toContain('Open the Planner');
  });
  it('lists the best targets right now as things to pick', () => {
    const html = render([], [target('M31', 70), target('M42', 55), target('M45', 40), target('M81', 35)]);
    expect(html).toContain('Best right now');
    for (const id of ['M31', 'M42', 'M45']) expect(html).toContain(id);
    expect(html.match(/<button/g)?.length).toBeLessThanOrEqual(3);
  });
});
