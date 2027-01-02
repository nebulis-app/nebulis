// @vitest-environment jsdom
// The server sends codes for a stack's progress, its problems and the frames it left out. Every code has words in every language.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { PlannedStackSchema, StackRunResponseSchema } from '../../server/lib/stacking/stackSchemas';
import type { StackRun } from '../../src/lib/api/stacks';
import { useStacks } from '../../src/hooks/useStacks';
import { StackReportView } from '../../src/components/stacking/StackReport';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { waitFor } from './helpers/renderHook';

const api = vi.hoisted(() => ({ listStacks: vi.fn() }));
vi.mock('../../src/lib/api/stacks', async importOriginal => ({ ...(await importOriginal<typeof import('../../src/lib/api/stacks')>()), ...api }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const run = StackRunResponseSchema.shape, report = run.report.unwrap().shape;
const CODES: Record<string, readonly string[]> = {
  stage: run.stage.unwrap().options,
  error: run.error.unwrap().shape.code.options,
  leftOut: report.leftOut.element.shape.reason.options,
  warning: report.warnings.element.options,
  match: PlannedStackSchema.shape.calibration.shape.dark.options,
};
const LOCALES = path.join(__dirname, '../../src/locales');

const aRun = (over: Partial<StackRun> = {}): StackRun => ({
  id: 'run-1', objectId: 'M42', specId: 'lp', nights: ['2026-12-07'], filter: 'LP', panel: null, rigLabel: null, rejection: 'auto', combineGains: false,
  state: 'running', stage: 'aligning', done: 1, total: 3, error: null, report: null, processedId: null,
  createdAt: '2026-12-08T01:00:00Z', startedAt: '2026-12-08T01:00:00Z', finishedAt: null, ...over,
});

beforeAll(async () => {
  await i18n.changeLanguage('en');
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
beforeEach(() => api.listStacks.mockReset());

function mount(node: ReactNode): { host: HTMLElement; unmount: () => void } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => root.render(<ThemeProvider><QueryClientProvider client={client}>{node}</QueryClientProvider></ThemeProvider>));
  return { host, unmount: () => act(() => root.unmount()) };
}

describe('what a stack says', () => {
  for (const locale of fs.readdirSync(LOCALES).filter(l => fs.statSync(path.join(LOCALES, l)).isDirectory())) {
    it(`has words for every code in ${locale}`, () => {
      const { stacking } = JSON.parse(fs.readFileSync(path.join(LOCALES, locale, 'observations.json'), 'utf8')) as { stacking: Record<string, Record<string, string>> };
      const missing = Object.entries(CODES).flatMap(([group, codes]) => codes.filter(c => !stacking[group]?.[c]).map(c => `${group}.${c}`));
      expect(missing).toEqual([]);
    });
  }

  it('lists every frame a stack left out with the reason', () => {
    const leftOut = CODES.leftOut.map((reason, i) => ({ name: `frame-${i}.fit`, reason }));
    const done = aRun({
      state: 'done', report: {
        framesUsed: 20, framesTotal: 20 + leftOut.length, exposureSec: 600, leftOut: leftOut as NonNullable<StackRun['report']>['leftOut'],
        calibration: { dark: 'matched', flat: 'missing', bias: 'notNeeded' }, warnings: ['darkSize'], coverage: null, reference: 'frame.fit',
        fwhmPx: 3.21, solved: true, width: 1080, height: 1920, seconds: 64,
      },
    });
    const { unmount } = mount(<StackReportView run={done} onClose={() => {}} />);
    const text = document.body.textContent ?? '';
    for (const { name } of leftOut) expect(text).toContain(name);
    expect(text).toContain('20 of 29');
    expect(text).toContain('How it was made');
    unmount();
  });
});

describe('useStacks', () => {
  function Probe({ onValue }: { onValue: (v: ReturnType<typeof useStacks>) => void }) {
    onValue(useStacks('M42'));
    return null;
  }

  it('asks again while a stack is running, and stops once it is done', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      api.listStacks.mockResolvedValueOnce([aRun()]).mockResolvedValue([aRun({ state: 'done' })]);
      let seen: ReturnType<typeof useStacks> = { runs: [], active: [] };
      const { unmount } = mount(<Probe onValue={v => { seen = v; }} />);
      await waitFor(() => seen.active.length === 1, 'the running stack');
      await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
      expect(seen.active).toEqual([]);
      expect(seen.runs).toHaveLength(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(api.listStacks).toHaveBeenCalledTimes(2);
      unmount();
    } finally { vi.useRealTimers(); }
  });
});
