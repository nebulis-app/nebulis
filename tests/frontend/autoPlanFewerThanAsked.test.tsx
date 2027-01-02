// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../../src/i18n';
import { AutoPlanModal } from '../../src/components/planner/AutoPlanModal';

const api = vi.hoisted(() => ({ generateNightPlanWithWeather: vi.fn() }));
vi.mock('../../src/lib/api/planner', () => api);
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));
vi.mock('../../src/hooks/useBestSettings', () => ({ useBestSettings: () => ({ data: { ruleOn: true } }) }));
vi.mock('../../src/hooks/useIntegrationProgress', () => ({ useIntegrationProgress: () => () => null }));
vi.mock('../../src/hooks/usePlannerTelescope', () => ({ usePlannerTelescope: () => ({ fov: null, telescopeId: null }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const start = new Date('2026-12-31T03:00:00Z');
const end = new Date('2026-12-31T05:00:00Z');
const block = {
  target: { id: 'M81', name: 'Bode\'s Galaxy', type: 'Galaxy', majorAxisArcmin: 27, minorAxisArcmin: 14 },
  start, end, meanAlt: 60, moonVerdict: 'ok', moonSeparation: 90,
};
const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim().startsWith(label));

/** Builds a plan of one block with the given remembered choices, and returns what the preview says. */
async function preview(choices: Record<string, unknown>): Promise<string> {
  localStorage.setItem('planner.planMyNightChoices', JSON.stringify(choices));
  api.generateNightPlanWithWeather.mockResolvedValue({ blocks: [block], notWorthIt: false, weather: null, goals: null });
  document.body.innerHTML = '';
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AutoPlanModal targets={[]} observerLat={42} observerLon={-93} scheduleStart={start} scheduleHardEnd={end}
          moonIllumination={0.2} minAlt={30} visibleSkyMap={null} nightLabel="Tonight" isDark onApply={() => {}} onClose={() => {}} />
      </QueryClientProvider>,
    );
  });
  await act(async () => { button('Build my plan')?.click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain('lined up'));
  const text = document.body.textContent ?? '';
  act(() => root.unmount());
  return text;
}

describe('Plan My Night with fewer targets than asked for', () => {
  afterEach(() => localStorage.clear());

  it('says so', async () => {
    expect(await preview({ splitMode: 'count', objectCount: 3 }))
      .toContain('Fewer than the 3 targets you asked for fit between your start and end times.');
  });

  it('says nothing when a number of targets was not asked for', async () => {
    expect(await preview({ splitMode: 'perObject' })).not.toContain('Fewer than');
  });

  it('says nothing when the number asked for was met', async () => {
    expect(await preview({ splitMode: 'count', objectCount: 1 })).not.toContain('Fewer than');
  });
});
