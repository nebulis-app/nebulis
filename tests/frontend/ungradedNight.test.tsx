// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { FrameReview } from '../../src/components/frameReview/FrameReview';
import { NightQueueChip } from '../../src/components/objectMedia/NightQueueChip';
import { ObservationTabs } from '../../src/components/observationDetail/ObservationTabs';
import { buildObjectMetrics } from '../../src/components/objectDetail/objectStats';
import { queueOf } from '../../src/lib/frameReview/logic';
import { reviewStateOf } from '../../src/lib/frameReview/useFrameNights';
import { useNightsFrameAnalysis } from '../../src/hooks/useNightsFrameAnalysis';
import { renderHook, queryWrapper, waitFor } from './helpers/renderHook';

const api = vi.hoisted(() => ({ getFrameAnalysis: vi.fn(), queueFrameMeasuring: vi.fn(async () => ({})) }));
vi.mock('../../src/lib/api/frameAnalysis', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/lib/api/frameAnalysis')>()), ...api,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(async () => {
  await i18n.changeLanguage('en');
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
beforeEach(() => { document.body.innerHTML = ''; api.queueFrameMeasuring.mockClear(); });

const row = (second: string) => ({
  path: `Moon/a_20261120-2100${second}.fit`, name: `a_20261120-2100${second}.fit`, timestamp: `20261120-2100${second}`,
  thumbUrl: null, downloadUrl: '/x', file: { path: `Moon/a_20261120-2100${second}.fit` }, metrics: null, verdict: null, review: null, kept: true,
});
const moonNight = {
  objectId: 'Moon', date: '2026-11-20', graded: false, frames: [row('00'), row('10')], reference: null,
  measured: 0, total: 2, pending: 0, failures: {},
};

describe('the frame list of a night that is not graded', () => {
  it('lists every frame with no grading, says why, and never asks the server to measure', async () => {
    api.getFrameAnalysis.mockResolvedValue(moonNight);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onExport = vi.fn();
    act(() => {
      createRoot(host).render(<ThemeProvider><QueryClientProvider client={client}><MemoryRouter>
        <FrameReview objectId="Moon" objectName="The Moon" date="2026-11-20" isAdmin onExportForStacking={onExport} />
      </MemoryRouter></QueryClientProvider></ThemeProvider>);
    });
    await waitFor(() => host.querySelectorAll('li[data-frame-path]').length === 2, 'both frames');

    const text = host.textContent ?? '';
    expect(text).toContain('Sun, Moon and planet frames are not graded.');
    expect(text).not.toMatch(/Score|Stars|Width px|Elong|Noise|Signal|To decide|Not measured|Fair/i);
    expect([...host.querySelectorAll('[role="columnheader"]')].map(el => el.textContent)).toEqual(['Time', 'File']);
    expect([...host.querySelectorAll('[role="group"] button[aria-pressed]')].map(el => el.textContent?.replace(/\d+$/, '')))
      .toEqual(['All', 'Not rejected', 'Rejected', 'Previews']);
    expect([...host.querySelectorAll('button')].some(b => /Export for stacking/.test(b.textContent ?? ''))).toBe(true);
    expect(api.queueFrameMeasuring).not.toHaveBeenCalled();
  });
});

describe('the frame list of a wide capture', () => {
  it('says star trail, Milky Way and meteor frames are not graded, and offers no grading', async () => {
    api.getFrameAnalysis.mockResolvedValue({ ...moonNight, objectId: 'DWARF Star Trails' });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() => {
      createRoot(host).render(<ThemeProvider><QueryClientProvider client={client}><MemoryRouter>
        <FrameReview objectId="DWARF Star Trails" objectName="DWARF Star Trails" date="2026-11-20" isAdmin />
      </MemoryRouter></QueryClientProvider></ThemeProvider>);
    });
    await waitFor(() => host.querySelectorAll('li[data-frame-path]').length === 2, 'both frames');
    expect(host.textContent).toContain('Star trail, Milky Way and meteor frames are not graded.');
    expect(host.textContent).not.toContain('Sun, Moon');
    expect([...host.querySelectorAll('button')].some(b => /Reject \d+ bad/.test(b.textContent ?? ''))).toBe(false);
    expect(api.queueFrameMeasuring).not.toHaveBeenCalled();
  });
});

describe('the counts of a night that is not graded', () => {
  const queue = queueOf({ graded: false, total: 2, measured: 0, pending: 0, frames: [] });

  it('has nothing to decide and nothing left to measure', () => {
    expect(queue).toMatchObject({ graded: false, toDecide: 0, complete: true, measuring: false, partlyMeasured: false });
  });

  it('does not hold the object back from being ready to stack', () => {
    const night = { date: '2026-11-20', graded: false, total: 2, measured: 0, pending: 0, failures: {}, frames: [] };
    expect(reviewStateOf([night], 1)).toMatchObject({ allDecided: true, toDecide: 0 });
  });

  it('reads an older server, which says nothing, as graded', () => {
    expect(queueOf({ total: 2, measured: 0, pending: 0, frames: [] })).toMatchObject({ graded: true, complete: false });
  });

  it('shows no status chip', () => {
    const host = document.createElement('div');
    act(() => { createRoot(host).render(<ThemeProvider><NightQueueChip queue={queue} always /></ThemeProvider>); });
    expect(host.textContent).toBe('');
  });

  it('is not offered for measuring before a stacking export', async () => {
    api.getFrameAnalysis.mockResolvedValue(moonNight);
    const { wrapper } = queryWrapper();
    const { result } = renderHook(() => useNightsFrameAnalysis('Moon', ['2026-11-20']), wrapper);
    await waitFor(() => result.current.loaded);
    expect(result.current).toMatchObject({ unmeasuredNights: [], unmeasuredFrames: 0 });
  });
});

describe('the night page tabs of the Sun, Moon or a planet', () => {
  const tabs = (counts: { subframes: number; processed: number }, over: { hideEmpty?: boolean; active?: 'images' | 'subframes'; dragActive?: boolean } = {}) => {
    const host = document.createElement('div');
    act(() => {
      createRoot(host).render(<ThemeProvider><ObservationTabs active={over.active ?? 'images'} onChange={() => {}} hideEmpty={over.hideEmpty ?? true}
        dragActive={over.dragActive} onDropFileOnProcessed={() => {}} counts={{ images: 1, videos: 0, ...counts }} /></ThemeProvider>);
    });
    return [...host.querySelectorAll('[role="tab"]')].map(el => el.textContent?.replace(/\d+$/, ''));
  };

  it('leaves out Sub-frames and Processed while they are empty', () => {
    expect(tabs({ subframes: 0, processed: 0 })).toEqual(['All', 'Logbook']);
  });

  it('shows each once it holds something', () => {
    expect(tabs({ subframes: 8, processed: 2 })).toEqual(['All', 'Sub-frames', 'Processed', 'Logbook']);
  });

  it('keeps the tab being looked at, and offers the drop target while a picture is dragged', () => {
    expect(tabs({ subframes: 0, processed: 0 }, { active: 'subframes' })).toEqual(['All', 'Sub-frames', 'Logbook']);
    expect(tabs({ subframes: 0, processed: 0 }, { dragActive: true })).toHaveLength(3);
  });

  // The Logbook tab is on every night, so the first entry can be written.
  it('leaves other objects as they were', () => {
    expect(tabs({ subframes: 0, processed: 0 }, { hideEmpty: false })).toEqual(['All', 'Sub-frames', 'Processed', 'Logbook']);
  });
});

describe('the object banner figures', () => {
  const totals = { nights: 2, observations: 2, integrationSec: null, framesStacked: null, subFrames: 0, processed: 0, stacked: 3 };
  const keys = (opts?: { integration: boolean }) => buildObjectMetrics(totals as never, i18n.getFixedT('en', 'library') as never, opts).map(m => m.key);

  it('has no integration figure for the Sun, Moon or a planet', () => {
    expect(keys({ integration: false })).toEqual(['nights', 'processed']);
    expect(keys()).toEqual(['nights', 'integration', 'processed']);
  });
});
