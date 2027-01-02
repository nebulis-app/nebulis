// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n, { loadLanguage } from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { HistoryTab } from '../../src/components/telescopeControl/HistoryTab';
import { LastSessionLine } from '../../src/components/telescopeControl/LastSessionLine';
import { hasItsFrames, wantsSubFrames, integrationSeconds, isUntargeted, lastFinishedSession, mergeRuns, mosaicPanelOf, nightGroups, nightSessions, nightSummary, sessionVerdict } from '../../src/lib/sessionHistory';
import type { ScopeLogOverview, ScopeLogSession } from '../../src/lib/api/seestarScope';
import { deleteScopeLogSession, syncScopeLogSession } from '../../src/lib/api/seestarScope';
import { getImportStatus } from '../../src/lib/api/library';

vi.mock('../../src/lib/api/seestarScope', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/lib/api/seestarScope')>()),
  deleteScopeLogSession: vi.fn().mockResolvedValue(undefined),
  syncScopeLogSession: vi.fn().mockResolvedValue({ objectId: 'M81' }),
}));

vi.mock('../../src/lib/api/library', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/lib/api/library')>()),
  getImportStatus: vi.fn().mockResolvedValue({ running: false, error: null, canceled: false, filesTotal: 0, filesDone: 0 }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => { await i18n.changeLanguage('en'); });

function session(patch: Partial<ScopeLogSession>): ScopeLogSession {
  return {
    id: crypto.randomUUID(), telescopeId: 'a', night: '2026-11-13', startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T04:00:00Z',
    reason: 'capture', target: 'M 81', samples: 10, durationS: 3600, startBattery: 90, endBattery: 70, minBattery: 70, pluggedIn: false, maxCpuTempC: 45,
    minSignalDbm: -60, minFreeMb: 50000, latitude: null, longitude: null, siteName: null, polarTotalDeg: null, polarAzimuthDeg: null,
    polarAltitudeDeg: null, polarAt: null, exposureS: 30, framesStacked: 100, framesDropped: 2, picture: null, health: null, healthFrames: [],
    inLibrary: false, pictureUrl: null,
    // As the server does: the object follows the target.
    objectId: patch.target === null ? null : (patch.target ?? 'M 81').replace(/\s+/g, ''), ...patch,
  };
}

describe('how a session is judged', () => {
  const sharp = { status: 'good' as const, reasons: [], frameCount: 24, medianFwhm: 1.8, medianStars: 300, medianElongation: 1.1 };

  it('calls a night that kept 8% of its time poor, however sharp its frames were', () => {
    // 2 h 31 m of imaging, 11 m 50 s kept: the telescope's storage was full.
    expect(sessionVerdict(session({ health: sharp, durationS: 9060, exposureS: 10, framesStacked: 71, minFreeMb: 189 })))
      .toEqual({ status: 'poor', cause: 'kept', percent: 8 });
  });

  it('keeps the star verdict for a night that kept most of its time', () => {
    expect(sessionVerdict(session({ health: sharp }))).toEqual({ status: 'good', cause: 'stars', percent: 83 });
  });

  it('asks for a look between a quarter and a half, and says so with no star measurement either', () => {
    expect(sessionVerdict(session({ framesStacked: 40 }))).toEqual({ status: 'watch', cause: 'kept', percent: 33 });
  });

  it('never calls a session good when the storage ran out', () => {
    expect(sessionVerdict(session({ health: sharp, minFreeMb: 189 }))).toMatchObject({ status: 'watch', cause: 'storage' });
  });

  it('lets poor stars outrank a middling share', () => {
    expect(sessionVerdict(session({ health: { ...sharp, status: 'poor' }, framesStacked: 40 }))).toMatchObject({ status: 'poor', cause: 'stars' });
  });

  it('does not judge the share of a short session, or of one whose frames the telescope did not count', () => {
    expect(sessionVerdict(session({ durationS: 600, framesStacked: 1 }))).toBeNull();
    expect(sessionVerdict(session({ framesStacked: null, libraryFrames: 3 }))).toBeNull();
    const [run] = mergeRuns([
      session({ health: sharp, framesStacked: 5 }),
      session({ health: sharp, framesStacked: null, startedAt: '2026-11-14T04:05:00Z', endedAt: '2026-11-14T05:00:00Z' }),
    ]);
    expect(sessionVerdict(run!)).toMatchObject({ status: 'good', cause: 'stars', percent: null });
  });
});

describe('which sessions the card lists', () => {
  it('lists every finished session of the last finished night, newest first, across objects', () => {
    const list = nightSessions([
      session({ target: 'M 81', startedAt: '2026-11-14T02:00:00Z' }),
      session({ target: 'M 82', startedAt: '2026-11-14T04:00:00Z' }),
      session({ target: 'M 42', night: '2026-11-12', startedAt: '2026-11-13T03:00:00Z' }),
      session({ target: 'M 1', endedAt: null, startedAt: '2026-11-14T05:00:00Z' }),
      session({ target: null, startedAt: '2026-11-14T06:00:00Z' }),
    ]);
    expect(list.map(s => s.target)).toEqual(['M 82', 'M 81']);
  });

  it('lists nothing when nothing has finished', () => {
    expect(nightSessions([session({ endedAt: null })])).toEqual([]);
  });

  it('groups every finished session by night, newest night first and newest session first within it', () => {
    const groups = nightGroups([
      session({ target: 'M 42', night: '2026-11-12', startedAt: '2026-11-13T03:00:00Z' }),
      session({ target: 'M 81', night: '2026-11-13', startedAt: '2026-11-14T02:00:00Z' }),
      session({ target: 'M 82', night: '2026-11-13', startedAt: '2026-11-14T04:00:00Z' }),
      session({ target: 'M 1', night: '2026-11-13', endedAt: null, startedAt: '2026-11-14T05:00:00Z' }),
      session({ target: null, night: '2026-11-11', startedAt: '2026-11-12T03:00:00Z' }),
      session({ target: 'M 31', night: '2026-11-10', startedAt: '2026-11-11T03:00:00Z' }),
    ]);
    expect(groups.map(g => g.night)).toEqual(['2026-11-13', '2026-11-12', '2026-11-10']);
    expect(groups[0]!.sessions.map(s => s.target)).toEqual(['M 82', 'M 81']);
    expect(nightGroups([])).toEqual([]);
  });

  it('can list a night earliest first, and can include the hand recordings, which the default leaves out', () => {
    const list = [
      session({ target: 'Tadpoles', night: '2026-11-20', startedAt: '2026-11-21T02:30:00Z' }),
      session({ target: 'Jellyfish', night: '2026-11-20', startedAt: '2026-11-21T03:11:00Z' }),
      session({ target: 'Ton 618', night: '2026-11-20', startedAt: '2026-11-21T10:03:00Z' }),
      session({ target: null, reason: 'manual', night: '2026-11-20', startedAt: '2026-11-21T04:00:00Z' }),
      session({ target: null, reason: 'plan', night: '2026-11-20', startedAt: '2026-11-21T05:00:00Z' }),
    ];
    expect(nightGroups(list)[0]!.sessions.map(s => s.target)).toEqual(['Ton 618', 'Jellyfish', 'Tadpoles']);
    expect(nightGroups(list, { earliestFirst: true })[0]!.sessions.map(s => s.target)).toEqual(['Tadpoles', 'Jellyfish', 'Ton 618']);
    expect(nightGroups(list, { includeRecordings: true, earliestFirst: true })[0]!.sessions.map(s => s.target)).toEqual(['Tadpoles', 'Jellyfish', null, null, 'Ton 618']);
  });

  it('knows a session with no target: finished, no target, whoever started it', () => {
    expect(isUntargeted(session({ target: null, reason: 'manual' }))).toBe(true);
    expect(isUntargeted(session({ target: null, reason: 'plan' }))).toBe(true);
    expect(isUntargeted(session({ target: null, reason: 'capture' }))).toBe(true);
    expect(isUntargeted(session({ target: 'M 81', reason: 'manual' }))).toBe(false);
    expect(isUntargeted(session({ target: null, reason: 'manual', endedAt: null }))).toBe(false);
  });

  it('sums a night up: distinct targets, time, integration only when every session knows it, storage full, and not the empty starts', () => {
    const night = [
      session({ target: 'M 81', durationS: 3600, framesStacked: 100, exposureS: 30 }),
      session({ target: 'M81', durationS: 1800, framesStacked: 50, exposureS: 30 }),
      session({ target: 'M 82', durationS: 600, framesStacked: 0, exposureS: 30 }),
      session({ target: 'M 42', durationS: 1200, framesStacked: 40, exposureS: 30, minFreeMb: 200 }),
    ];
    expect(nightSummary(night)).toEqual({ targets: 2, imagingS: 6600, integratedS: 5700, framesStacked: 190, framesDropped: 6, storageFull: 1 });
    // A plan reports no stack count, so a total of the few that do would read as the whole night: it is left out.
    const withPlan = nightSummary([...night, session({ target: 'Flaming Star', framesStacked: null, exposureS: null })]);
    expect(withPlan.integratedS).toBeNull();
    expect(withPlan.framesStacked).toBeNull();
    expect(withPlan.framesDropped).toBeNull();
    expect(nightSummary([])).toEqual({ targets: 0, imagingS: 0, integratedS: null, framesStacked: null, framesDropped: null, storageFull: 0 });
  });

  it('falls back to the library\'s sub-frames for integration, when the telescope gave no figures', () => {
    const plan = { framesStacked: null, exposureS: null, libraryFrames: 38, libraryExposureS: 30 };
    expect(integrationSeconds(plan)).toBe(1140);
    // The telescope's own figures win when it has them.
    expect(integrationSeconds({ framesStacked: 100, exposureS: 20, libraryFrames: 38, libraryExposureS: 30 })).toBe(2000);
    expect(integrationSeconds({ framesStacked: null, exposureS: null, libraryFrames: 38, libraryExposureS: null })).toBeNull();
    expect(integrationSeconds({ framesStacked: null, exposureS: null })).toBeNull();
  });

  it('adds up the library\'s frames in a night: the frames of every session, but "dropped" only when every session knows it', () => {
    const own = session({ target: 'M 81', framesStacked: 100, framesDropped: 2, exposureS: 30 });
    const plan = session({ target: 'M 82', framesStacked: null, framesDropped: null, exposureS: null, libraryFrames: 38, libraryExposureS: 30 });
    expect(nightSummary([own, plan])).toMatchObject({ integratedS: 4140, framesStacked: 138, framesDropped: null });
    expect(nightSummary([own, own])).toMatchObject({ framesStacked: 200, framesDropped: 4 });
    // A plan with nothing in the library leaves the totals unknown rather than low.
    expect(nightSummary([own, session({ target: 'M 42', framesStacked: null, exposureS: null })])).toMatchObject({ integratedS: null, framesStacked: null });
  });

  it('keeps a session after midnight with the night it began, whatever its UTC date', () => {
    const groups = nightGroups([session({ target: 'M 82', night: '2026-11-13', startedAt: '2026-11-14T06:30:00Z' })]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.night).toBe('2026-11-13');
  });

  it('points at the most recent finished session with a target', () => {
    expect(lastFinishedSession([
      session({ target: 'M 81', startedAt: '2026-11-14T02:00:00Z' }),
      session({ target: 'M 82', startedAt: '2026-11-14T04:00:00Z' }),
      session({ target: 'M 1', endedAt: null, startedAt: '2026-11-14T05:00:00Z' }),
      session({ target: null, startedAt: '2026-11-14T06:00:00Z' }),
    ])?.target).toBe('M 82');
    expect(lastFinishedSession([session({ endedAt: null })])).toBeNull();
  });

  it('works out integration only when both figures are known', () => {
    expect(integrationSeconds({ framesStacked: 100, exposureS: 30 })).toBe(3000);
    expect(integrationSeconds({ framesStacked: null, exposureS: 30 })).toBeNull();
  });
});

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount(sessions: ScopeLogSession[], syncsSubFrames = false, running = false, node?: (client: QueryClient) => ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchInterval: false } } });
  const overview: ScopeLogOverview = { recording: { recording: false, manual: false, sessionId: null, reason: null }, sessions, keepDays: 365, syncsSubFrames };
  client.setQueryData(['seestar-log', 'a'], overview);
  client.setQueryData(['import-status'], { running, currentObject: running ? 'M81' : null, filesDone: 0, filesTotal: 0 });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(<ThemeProvider><QueryClientProvider client={client}><MemoryRouter>{node ? node(client) : <HistoryTab isDark id="a" />}</MemoryRouter></QueryClientProvider></ThemeProvider>);
  });
}

describe('one run in the list when a refocus split it', () => {
  // A refocus stops the telescope's plan and starts it again, so one target comes back as several sessions a few minutes apart.
  const part = (patch: Partial<ScopeLogSession>) => session({ target: 'M 81', ...patch });

  it('merges back-to-back sessions of one target into one run: light added up, first start, last end, newest picture', () => {
    const runs = mergeRuns([
      part({ id: 'a', startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T03:40:00Z', durationS: 2400, framesStacked: 60, framesDropped: 1, samples: 10, pictureUrl: '/a.jpg', maxCpuTempC: 40, minSignalDbm: -55, startBattery: 90, endBattery: 80 }),
      part({ id: 'b', startedAt: '2026-11-14T03:44:00Z', endedAt: '2026-11-14T04:20:00Z', durationS: 2160, framesStacked: 40, framesDropped: 0, samples: 8, pictureUrl: '/b.jpg', maxCpuTempC: 47, minSignalDbm: -62, startBattery: 79, endBattery: 70 }),
      part({ id: 'c', startedAt: '2026-11-14T04:25:00Z', endedAt: '2026-11-14T05:00:00Z', durationS: 2100, framesStacked: 30, framesDropped: 2, samples: 7, pictureUrl: null }),
    ]);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      id: 'c', startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T05:00:00Z', durationS: 6660, samples: 25,
      framesStacked: 130, framesDropped: 3, pictureUrl: '/b.jpg', maxCpuTempC: 47, minSignalDbm: -62, startBattery: 90, endBattery: 70,
    });
    expect(runs[0]!.parts.map(p => p.id)).toEqual(['a', 'b', 'c']);
    expect(integrationSeconds(runs[0]!)).toBe(130 * 30);
  });

  it('adds up the library\'s frames of the parts of a run, and keeps the exposure', () => {
    const runs = mergeRuns([
      part({ id: 'a', startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T03:40:00Z', framesStacked: null, exposureS: null, libraryFrames: 60, libraryExposureS: 30 }),
      part({ id: 'b', startedAt: '2026-11-14T03:44:00Z', endedAt: '2026-11-14T04:20:00Z', framesStacked: null, exposureS: null, libraryFrames: 40, libraryExposureS: 30 }),
    ]);
    expect(runs[0]).toMatchObject({ libraryFrames: 100, libraryExposureS: 30 });
    expect(integrationSeconds(runs[0]!)).toBe(3000);
  });

  it('keeps different targets, different nights, and sessions more than half an hour apart as separate runs', () => {
    const runs = mergeRuns([
      part({ id: 'a', target: 'M 81', startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T03:30:00Z' }),
      part({ id: 'b', target: 'M 82', startedAt: '2026-11-14T03:32:00Z', endedAt: '2026-11-14T04:00:00Z' }),
      part({ id: 'c', target: 'M 82', startedAt: '2026-11-14T04:31:00Z', endedAt: '2026-11-14T05:00:00Z' }),
      part({ id: 'd', target: 'M 82', night: '2026-11-14', startedAt: '2026-11-14T05:02:00Z', endedAt: '2026-11-14T05:30:00Z' }),
    ]);
    expect(runs.map(r => r.id).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(runs.every(r => r.parts.length === 1)).toBe(true);
  });

  it('merges across the half hour limit exactly, and reads "M 81" and "M81" as one target', () => {
    const runs = mergeRuns([
      part({ id: 'a', target: 'M 81', startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T03:30:00Z' }),
      part({ id: 'b', target: 'M81', startedAt: '2026-11-14T04:00:00Z', endedAt: '2026-11-14T04:30:00Z' }),
    ]);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.parts).toHaveLength(2);
  });

  it('leaves out sessions that have not finished or have no target, and orders the rest newest first', () => {
    const runs = mergeRuns([
      part({ id: 'a', target: 'M 42', startedAt: '2026-11-14T02:00:00Z', endedAt: '2026-11-14T02:30:00Z' }),
      part({ id: 'x', endedAt: null, startedAt: '2026-11-14T05:00:00Z' }),
      part({ id: 'y', target: null, startedAt: '2026-11-14T06:00:00Z' }),
      part({ id: 'b', target: 'M 1', startedAt: '2026-11-14T04:00:00Z', endedAt: '2026-11-14T04:30:00Z' }),
    ]);
    expect(runs.map(r => r.id)).toEqual(['b', 'a']);
  });

  it('keeps the unknown figures unknown: no frames in any part is not zero frames', () => {
    const runs = mergeRuns([
      part({ id: 'a', framesStacked: null, framesDropped: null, startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T03:30:00Z' }),
      part({ id: 'b', framesStacked: null, framesDropped: null, startedAt: '2026-11-14T03:35:00Z', endedAt: '2026-11-14T04:00:00Z' }),
    ]);
    expect(runs[0]).toMatchObject({ framesStacked: null, framesDropped: null });
  });

  it('puts the star health of the newest part with measurements on the run, and joins the charts in time order', () => {
    const health = (n: number) => ({ status: 'good' as const, reasons: [], frameCount: n, medianFwhm: 2, medianStars: 400, medianElongation: 1.1 });
    const runs = mergeRuns([
      part({ id: 'a', startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T03:30:00Z', health: health(10), healthFrames: [{ at: '2026-11-14T03:10:00Z', fwhm: 2.0, starCount: 400, elongation: 1.1 }] }),
      part({ id: 'b', startedAt: '2026-11-14T03:35:00Z', endedAt: '2026-11-14T04:00:00Z', health: null, healthFrames: [] }),
      part({ id: 'c', startedAt: '2026-11-14T04:05:00Z', endedAt: '2026-11-14T04:30:00Z', health: health(20), healthFrames: [{ at: '2026-11-14T04:10:00Z', fwhm: 2.1, starCount: 410, elongation: 1.1 }] }),
    ]);
    expect(runs[0]!.health?.frameCount).toBe(20);
    expect(runs[0]!.healthFrames.map(f => f.at)).toEqual(['2026-11-14T03:10:00Z', '2026-11-14T04:10:00Z']);
  });

  it('shows one card for the run in History, saying it came in parts', () => {
    mount([
      part({ id: 'a', startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T03:40:00Z', framesStacked: 60 }),
      part({ id: 'b', startedAt: '2026-11-14T03:44:00Z', endedAt: '2026-11-14T04:20:00Z', framesStacked: 40 }),
    ]);
    const rows = [...host!.querySelectorAll('section[aria-label] li')];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('100 stacked');
    expect(rows[0]!.textContent).toContain('2 parts');
  });

  it('opens the whole run in the details, with each part listed', () => {
    mount([
      part({ id: 'a', startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T03:40:00Z', framesStacked: 60 }),
      part({ id: 'b', startedAt: '2026-11-14T03:44:00Z', endedAt: '2026-11-14T04:20:00Z', framesStacked: 40 }),
    ]);
    act(() => { host!.querySelector<HTMLButtonElement>('ul button')!.click(); });
    const text = document.body.querySelector('[role="dialog"]')?.textContent ?? '';
    expect(text).toContain('Parts');
    expect(text).toContain('60 stacked');
    expect(text).toContain('40 stacked');
  });

  // The Mac sends a mosaic as one telescope target per panel, "<object> r<row>c<column>", one after another.
  const panel = (id: string, target: string, from: string, to: string, frames: number) =>
    part({ id, target, startedAt: from, endedAt: to, framesStacked: frames });

  it('reads a mosaic\'s panels as one run named for the object, carrying the mosaic and its panel count', () => {
    const runs = mergeRuns([
      panel('a', 'M 42 r1c1', '2026-11-14T03:00:00Z', '2026-11-14T03:20:00Z', 30),
      panel('b', 'M 42 r1c2', '2026-11-14T03:22:00Z', '2026-11-14T03:42:00Z', 30),
      panel('c', 'M 42 r2c2', '2026-11-14T03:44:00Z', '2026-11-14T04:04:00Z', 30),
    ]);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ id: 'c', target: 'M 42', framesStacked: 90, mosaic: { name: 'M 42', panels: 3 } });
    expect(runs[0]!.parts.map(p => p.target)).toEqual(['M 42 r1c1', 'M 42 r1c2', 'M 42 r2c2']);
  });

  it('counts the panels of a rotated mosaic, not its visits', () => {
    const runs = mergeRuns([
      panel('a', 'M 31 r1c1', '2026-11-14T03:00:00Z', '2026-11-14T03:20:00Z', 30),
      panel('b', 'M 31 r1c2', '2026-11-14T03:23:00Z', '2026-11-14T03:43:00Z', 30),
      panel('c', 'M 31 r1c2', '2026-11-14T03:46:00Z', '2026-11-14T04:06:00Z', 30),
      panel('d', 'M 31 r1c1', '2026-11-14T04:09:00Z', '2026-11-14T04:29:00Z', 30),
    ]);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ target: 'M 31', mosaic: { name: 'M 31', panels: 2 } });
    expect(runs[0]!.parts).toHaveLength(4);
  });

  it('keeps panels of different mosaics, and an ordinary target, as their own runs', () => {
    const runs = mergeRuns([
      panel('a', 'M 42 r1c1', '2026-11-14T03:00:00Z', '2026-11-14T03:20:00Z', 30),
      panel('b', 'M 31 r1c1', '2026-11-14T03:22:00Z', '2026-11-14T03:42:00Z', 30),
      panel('c', 'M 42 r1c2', '2026-11-14T04:00:00Z', '2026-11-14T04:20:00Z', 30),
      panel('d', 'M 42', '2026-11-14T04:22:00Z', '2026-11-14T04:42:00Z', 30),
    ]);
    expect(runs.map(run => run.id).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(runs.every(run => run.mosaic === null)).toBe(true);
  });

  it('reads the mosaic and panel out of a target name, and nothing out of an ordinary one', () => {
    expect(mosaicPanelOf('M 42 r2c3')).toEqual({ name: 'M 42', key: 'm42' });
    expect(mosaicPanelOf('Tadpoles Nebula r1c1')).toEqual({ name: 'Tadpoles Nebula', key: 'tadpolesnebula' });
    expect(mosaicPanelOf('M 42')).toBeNull();
    expect(mosaicPanelOf(null)).toBeNull();
  });

  it('counts a mosaic as one target in the night header', () => {
    expect(nightSummary([
      session({ target: 'M 42 r1c1' }),
      session({ target: 'M 42 r2c1' }),
      session({ target: 'M 31' }),
    ]).targets).toBe(2);
  });

  it('shows one row for a mosaic, marked as a Nebulis mosaic with its panel count, and lists the panels in the details', () => {
    mount([
      panel('a', 'M 42 r1c1', '2026-11-14T03:00:00Z', '2026-11-14T03:20:00Z', 30),
      panel('b', 'M 42 r1c2', '2026-11-14T03:22:00Z', '2026-11-14T03:42:00Z', 30),
      panel('c', 'M 42 r2c2', '2026-11-14T03:44:00Z', '2026-11-14T04:04:00Z', 30),
    ]);
    const rows = [...host!.querySelectorAll('section[aria-label] li')];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('M 42');
    expect(rows[0]!.textContent).toContain('Nebulis mosaic');
    expect(rows[0]!.textContent).toContain('3 panels');
    expect(rows[0]!.textContent).not.toContain('r1c1');
    act(() => { host!.querySelector<HTMLButtonElement>('ul button')!.click(); });
    const text = document.body.querySelector('[role="dialog"]')?.textContent ?? '';
    expect(text).toContain('Panels');
    expect(text).toContain('M 42 r1c1');
    expect(text).toContain('90 / 6');
  });
});

describe('the History tab', () => {
  it('says so when there is no finished session, and still offers the readings log', () => {
    mount([session({ endedAt: null })]);
    const text = host!.textContent ?? '';
    expect(text).toContain('No finished sessions yet');
    expect(text).toContain('Record now');
  });

  it('lists the nights newest first, the newest open with its sessions earliest first and the older ones folded under a summary', () => {
    mount([
      session({ target: 'M 82', objectId: 'M82', inLibrary: true, startedAt: '2026-11-14T04:00:00Z' }),
      session({ target: 'M 81', startedAt: '2026-11-14T02:00:00Z' }),
      session({ target: 'M 42', night: '2026-11-12', startedAt: '2026-11-13T03:00:00Z', framesStacked: 40, framesDropped: 0 }),
    ]);
    const sections = [...host!.querySelectorAll('section[aria-label]')];
    expect(sections).toHaveLength(2);
    const [first, second] = sections.map(el => el.textContent ?? '');
    // The later night first, open, its evening reading down to the morning, and its header says what it held.
    expect(first).toContain('Friday');
    expect(first!.indexOf('M 81')).toBeLessThan(first!.indexOf('M 82'));
    expect(first).toContain('2 targets');
    // The night's totals sit in the header, in the columns of the figures they add up: light, then frames.
    expect(first).toContain('1h 40m');
    expect(first).toContain('200/4');
    expect(sections[0]!.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true');
    // The older night is folded: its header shows, its sessions do not, until it is opened.
    expect(second).toContain('Thursday');
    expect(second).toContain('1 target');
    expect(second).not.toContain('M 42');
    const toggle = sections[1]!.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    act(() => { toggle.click(); });
    expect(host!.querySelectorAll('section[aria-label]')[1]!.textContent).toContain('M 42');
    const text = host!.textContent ?? '';
    // Figures sit in their own columns, not in a sentence, and the library state is a quiet mark, not a word on every row.
    expect(text).toContain('100/2');
    // In the library is said to a screen reader, not drawn on every row.
    expect([...host!.querySelectorAll('.sr-only')].filter(el => el.textContent === 'In library')).toHaveLength(1);
    expect(text).not.toContain('Not in library');
    // It is a page, not a card: nothing scrolls inside the list.
    expect(host!.querySelector('section[aria-label] ul')?.className).not.toContain('overflow-y-auto');
  });

  it('is one list: the readings log is in each session\'s details, not a second list below', () => {
    mount([session({})]);
    expect(host!.textContent).not.toContain('Session log');
    expect(host!.textContent).not.toContain('Sessions');
    expect(host!.textContent).not.toContain('Keep logs for');
    expect(host!.querySelectorAll('ul[aria-label]').length).toBe(1);
  });

  it('offers the recording control in the header', () => {
    mount([session({})]);
    expect(host!.textContent).toContain('Record now');
  });

  it('does not say "/0" in the night header when the dropped frames are not known', () => {
    mount([
      session({ target: 'M 81', reason: 'plan', startedAt: '2026-11-14T02:00:00Z', framesStacked: null, framesDropped: null, exposureS: null, libraryFrames: 38, libraryExposureS: 30 }),
      session({ target: 'M 82', reason: 'plan', startedAt: '2026-11-14T04:00:00Z', framesStacked: null, framesDropped: null, exposureS: null, libraryFrames: 100, libraryExposureS: 30 }),
    ]);
    const header = host!.querySelector('section[aria-label] h3')!.textContent ?? '';
    expect(header).toContain('138');
    expect(header).not.toContain('138/');
  });

  it('lists a session with no target in its night, named for how it began, with no picture and nothing to sync', () => {
    mount([
      session({ target: 'M 81', startedAt: '2026-11-14T02:00:00Z' }),
      session({ target: null, reason: 'manual', objectId: null, startedAt: '2026-11-14T03:00:00Z', framesStacked: null, exposureS: null }),
      session({ target: null, reason: 'plan', objectId: null, startedAt: '2026-11-14T04:00:00Z', framesStacked: null, exposureS: null }),
    ]);
    const rows = [...host!.querySelectorAll('section[aria-label] li')];
    expect(rows).toHaveLength(3);
    expect(rows[1]!.textContent).toContain('Hand recording');
    expect(rows[2]!.textContent).toContain('Session with no target');
    expect(rows[1]!.textContent).not.toContain('Sync');
  });

  it('opens the details of a session with no target, named, without a sync button', () => {
    mount([session({ target: null, reason: 'manual', objectId: null, framesStacked: null, exposureS: null })]);
    act(() => { host!.querySelector<HTMLButtonElement>('ul button')!.click(); });
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('h3')?.textContent).toBe('Hand recording');
    expect(dialog.textContent).not.toContain('to library');
  });

  it('keeps the narrow layout, with its labeled line, in a pane beside another telescope on a wide screen', () => {
    mount([session({})], false, false, () => <HistoryTab isDark id="a" compact />);
    const row = host!.querySelector('li > div')!;
    expect(row.className).not.toContain('sm:grid-cols');
    expect(row.textContent).toContain('100 stacked, 2 dropped');
    expect(row.querySelector('.sm\\:hidden')).toBeNull();
    expect(host!.querySelector('[aria-hidden="true"].uppercase')).toBeNull();
  });

  it('shows a row\'s exposure and, when star size was measured, the frame quality, in their own columns', () => {
    mount([
      session({ target: 'M 81', startedAt: '2026-11-14T02:00:00Z', exposureS: 30, health: { status: 'good', reasons: [], frameCount: 40, medianFwhm: 1.8, medianStars: 573, medianElongation: 1.12 } }),
      session({ target: 'M 82', startedAt: '2026-11-14T04:00:00Z', exposureS: null, framesStacked: null }),
    ]);
    const rows = [...host!.querySelectorAll('section[aria-label] li')];
    expect(rows[0]!.textContent).toContain('30 s');
    expect(rows[0]!.textContent).toContain('Looking good');
    expect(rows[0]!.textContent).toContain('1.8 px');
    // A session that has neither shows nothing in those columns: no dash, no zero.
    expect(rows[1]!.textContent).not.toContain(' s');
    expect(rows[1]!.textContent).not.toContain('px');
    const header = host!.querySelector('[aria-hidden="true"].uppercase')!.textContent ?? '';
    expect(header).toContain('Exposure');
    expect(header).toContain('Frame quality');
  });

  it('names how each session began under its name, and gives every session a duration even when the telescope reported no frames', () => {
    mount([
      session({ target: 'M 81', reason: 'capture', startedAt: '2026-11-14T02:00:00Z', durationS: 3600 }),
      session({ target: 'M 82', reason: 'plan', startedAt: '2026-11-14T04:00:00Z', durationS: 5400, framesStacked: null, exposureS: null }),
    ]);
    const rows = [...host!.querySelectorAll('section[aria-label] li')];
    expect(rows[0]!.textContent).toContain('Capture');
    expect(rows[1]!.textContent).toContain('Plan');
    expect(rows[1]!.textContent).toContain('1h 30m');
    expect(host!.querySelector('[aria-hidden="true"].uppercase')!.textContent).toContain('Duration');
  });

  it('draws a night as one container, its rows divided by lines instead of each in a box of its own', () => {
    mount([session({}), session({ startedAt: '2026-11-14T04:00:00Z' })]);
    const night = host!.querySelector('section[aria-label]')!;
    expect(night.className).toContain('border');
    expect(night.querySelector('ul')!.className).toContain('divide-y');
    expect(night.querySelector('li > div')!.className).not.toMatch(/(^|\s)border(\s|$)/);
  });

  it('does not cap the rows narrower than the night header above them', () => {
    mount([session({})]);
    expect(host!.querySelector('section[aria-label] ul')?.parentElement?.className).not.toContain('max-w');
  });

  it('fills a plan session\'s exposure, integration and frames from the library, saying where the frames came from', () => {
    mount([session({ target: 'M 81', reason: 'plan', framesStacked: null, framesDropped: null, exposureS: null, libraryFrames: 38, libraryExposureS: 30 })]);
    const row = host!.querySelector('section[aria-label] li')!;
    expect(row.textContent).toContain('30 s');
    expect(row.textContent).toContain('19m');
    expect(row.querySelector('[title="38 sub-frames in your library"]')?.textContent).toBe('38');
    // The narrow line says it too, and nothing says "dropped" for a count that comes from files.
    expect(row.textContent).toContain('38 sub-frames in your library');
    expect(row.textContent).not.toContain('dropped');
  });

  it('lists the library\'s sub-frames among a session\'s figures when the telescope gave no count', () => {
    mount([session({ framesStacked: null, framesDropped: null, exposureS: null, libraryFrames: 38, libraryExposureS: 30 })]);
    act(() => { host!.querySelector<HTMLButtonElement>('ul button')!.click(); });
    const text = document.body.querySelector('[role="dialog"]')!.textContent ?? '';
    expect(text).toContain('Sub-frames in library');
    expect(text).toContain('38');
    expect(text).toContain('19m');
    expect(text).toContain('30 s');
  });

  it('says on a row that the telescope ran out of space, and offers Sync only where the library lacks the object', () => {
    mount([session({ target: 'IC447', minFreeMb: 200, inLibrary: true })]);
    expect(host!.textContent).toContain('Telescope storage full');
    expect([...host!.querySelectorAll('.sr-only')].some(el => el.textContent === 'In library')).toBe(true);
  });

  it('says a session is syncing while its object is being copied', () => {
    mount([session({})], false, true);
    expect(host!.textContent).toContain('Syncing');
  });

  it('says which filter the light came through, in the row and the details', () => {
    mount([session({ filterName: 'LP' })]);
    expect(host!.textContent).toContain('Filter LP');
    act(() => { host!.querySelector<HTMLButtonElement>('ul button')!.click(); });
    const text = document.body.querySelector('[role="dialog"]')!.textContent ?? '';
    expect(text).toContain('Filter');
    expect(text).toContain('LP');
  });

  it('opens the details: figures, "not measured" instead of zeros, and the sub-frames box at the telescope\'s setting', () => {
    mount([session({})], true);
    act(() => { host!.querySelector<HTMLButtonElement>('ul button')!.click(); });
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const text = dialog!.textContent ?? '';
    expect(text).toContain('100 / 2');
    expect(text).toContain('Star size was not measured');
    expect(text).not.toMatch(/Star size\s*0/);
    expect(text).toContain('Sync M81 to library');
    expect(dialog!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
  });

  it('deletes every logged session of a run after a second press, then closes the details', async () => {
    const mocked = vi.mocked(deleteScopeLogSession);
    mocked.mockClear();
    mount([
      session({ id: 'part-1', startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T03:40:00Z', framesStacked: 60 }),
      session({ id: 'part-2', startedAt: '2026-11-14T03:44:00Z', endedAt: '2026-11-14T04:20:00Z', framesStacked: 40 }),
    ]);
    act(() => { host!.querySelector<HTMLButtonElement>('ul button')!.click(); });
    const dialog = () => document.body.querySelector('[role="dialog"]');
    const del = () => [...dialog()!.querySelectorAll('button')].find(b => b.textContent?.match(/Delete session|Press again to delete/))!;
    expect(dialog()!.textContent).toContain('library are not touched');
    act(() => { del().click(); });
    expect(mocked).not.toHaveBeenCalled();
    expect(del().textContent).toBe('Press again to delete');
    await act(async () => { del().click(); });
    expect(mocked.mock.calls).toEqual([['a', 'part-1'], ['a', 'part-2']]);
    expect(dialog()).toBeNull();
  });

  const openDetails = () => { act(() => { host!.querySelector<HTMLButtonElement>('ul button')!.click(); }); return document.body.querySelector('[role="dialog"]')!; };

  it('offers a first sync when only older nights of the object are in the library, and says so once synced', () => {
    mount([session({ inLibrary: true, syncedSince: false })]);
    expect(openDetails().textContent).toContain('Sync M81 to library');
    expect(document.body.textContent).not.toContain('Synced to library');
    act(() => root?.unmount());
    host?.remove();
    mount([session({ inLibrary: true, syncedSince: true })]);
    const text = openDetails().textContent;
    expect(text).toContain('Sync again');
    expect(text).toContain('Synced to library');
  });

  it.each([[null, 'Synced to library'], ['The telescope did not answer', 'Sync failed: The telescope did not answer']])('says how a sync ended that was over before the first look (%s)', async (error, said) => {
    vi.mocked(getImportStatus).mockResolvedValue({ running: false, error, canceled: false, filesTotal: 2, filesDone: 2 } as Awaited<ReturnType<typeof getImportStatus>>);
    mount([session({})]);
    const dialog = openDetails();
    const button = [...dialog.querySelectorAll('button')].find(b => b.textContent?.includes('Sync M81 to library'))!;
    await act(async () => { button.click(); await new Promise(r => setTimeout(r, 30)); });
    expect(vi.mocked(syncScopeLogSession)).toHaveBeenCalled();
    expect(dialog.textContent).toContain(said);
  });

  it('shows the measured star figures when there are some', () => {
    mount([session({ health: { status: 'good', reasons: [], frameCount: 40, medianFwhm: 1.8, medianStars: 573, medianElongation: 1.12 } })]);
    act(() => { host!.querySelector<HTMLButtonElement>('ul button')!.click(); });
    const text = document.body.querySelector('[role="dialog"]')!.textContent ?? '';
    expect(text).toContain('1.8 px');
    expect(text).toContain('573');
    expect(text).toContain('Looking good');
    expect(text).not.toContain('not measured');
  });

  it('says plugged in instead of a battery range when the scope was charging all session', () => {
    const detail = (pluggedIn: boolean) => {
      mount([session({ startBattery: 100, endBattery: 100, pluggedIn })]);
      act(() => { host!.querySelector<HTMLButtonElement>('ul button')!.click(); });
      return document.body.querySelector('[role="dialog"]')!.textContent ?? '';
    };
    expect(detail(true)).toContain('Plugged in, 100%');
    expect(detail(true)).not.toContain('100% → 100%');
  });

  it('reads in every language with no leaked keys', async () => {
    for (const lang of ['de', 'es', 'fr', 'nl', 'it', 'pl', 'pt', 'en']) {
      await act(async () => { await loadLanguage(lang); });
      mount([session({ health: { status: 'watch', reasons: [], frameCount: 40, medianFwhm: 2, medianStars: 400, medianElongation: 1.2 } })], true);
      act(() => { host!.querySelector<HTMLButtonElement>('ul button')!.click(); });
      expect(document.body.textContent).not.toMatch(/telescopeControl\./);
      act(() => root?.unmount());
      host?.remove();
      document.body.innerHTML = '';
      root = null;
      host = null;
    }
  });
});

describe('the pointer on Operate', () => {
  it('says nothing until a session has finished', () => {
    mount([session({ endedAt: null })], false, false, () => <LastSessionLine isDark id="a" onOpen={() => {}} />);
    expect(host!.textContent).toBe('');
  });

  it('names the last finished session and opens the History tab', () => {
    const open = vi.fn();
    mount([
      session({ target: 'M 81', startedAt: '2026-11-14T02:00:00Z' }),
      session({ target: 'M 82', startedAt: '2026-11-14T04:00:00Z' }),
    ], false, false, () => <LastSessionLine isDark id="a" onOpen={open} />);
    expect(host!.textContent).toContain('Last session: M 82');
    act(() => { host!.querySelector<HTMLButtonElement>('button')!.click(); });
    expect(open).toHaveBeenCalledTimes(1);
    expect(host!.querySelector('button')?.textContent).toBe('View history');
  });
});

describe('hasItsFrames', () => {
  it('goes by the object for a session with a count of its own, and by the frames found for a plan', () => {
    expect(hasItsFrames({ framesStacked: 40, inLibrary: true })).toBe(true);
    expect(hasItsFrames({ framesStacked: 40, inLibrary: false })).toBe(false);
    // Another night of the object being in the library says nothing about a plan with no frames found.
    expect(hasItsFrames({ framesStacked: null, libraryFrames: null, inLibrary: true })).toBe(false);
    expect(hasItsFrames({ framesStacked: null, inLibrary: true })).toBe(false);
    expect(hasItsFrames({ framesStacked: null, libraryFrames: 12, inLibrary: true })).toBe(true);
  });
});

describe('wantsSubFrames', () => {
  it('follows the profile, except that a plan with no count of its own always needs the sub-frames', () => {
    expect(wantsSubFrames({ framesStacked: 40 }, false)).toBe(false);
    expect(wantsSubFrames({ framesStacked: 40 }, true)).toBe(true);
    expect(wantsSubFrames({ framesStacked: null }, false)).toBe(true);
  });
});

describe('one object under two names', () => {
  // A plan files a target under its common name, a run started by hand under its catalog number.
  const byHand = () => session({ target: 'M42', objectId: 'M42', framesStacked: 9, startedAt: '2026-11-14T03:00:00Z', endedAt: '2026-11-14T03:10:00Z' });
  const byPlan = () => session({ target: 'Orion Nebula', objectId: 'M42', framesStacked: 4, startedAt: '2026-11-14T03:12:00Z', endedAt: '2026-11-14T03:20:00Z' });

  it('is one run, called by its catalog number', () => {
    const runs = mergeRuns([byHand(), byPlan()]);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ label: 'M42', framesStacked: 13, target: 'Orion Nebula' });
  });

  it('is one target in the night, and one name on rows too far apart to merge', () => {
    const late = session({ target: 'Orion Nebula', objectId: 'M42', startedAt: '2026-11-14T08:00:00Z', endedAt: '2026-11-14T08:10:00Z' });
    const runs = mergeRuns([byHand(), late]);
    expect(runs.map(r => r.label)).toEqual(['M42', 'M42']);
    expect(nightSummary(runs).targets).toBe(1);
  });

  it('keeps two different objects apart', () => {
    expect(mergeRuns([byHand(), session({ target: 'M43', objectId: 'M43', startedAt: '2026-11-14T03:12:00Z', endedAt: '2026-11-14T03:20:00Z' })])).toHaveLength(2);
  });
});
