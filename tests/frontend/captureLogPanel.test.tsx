// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { CaptureLogPanel } from '../../src/components/observationDetail/CaptureLogPanel';
import type { CaptureNight } from '../../src/lib/api/captureLog';

beforeAll(async () => { await i18n.changeLanguage('en'); });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const night = {
  telescopeId: 'rig-2', telescopeName: 'Roof rig', targets: [], events: [], guideRuns: [],
  summary: { lights: 0, autofocus: 0, autofocusFailed: 0, flips: 0, rmsTotal: null, rmsRa: null, rmsDec: null, guideFrames: 0, guideDropped: 0, problems: 0 },
} as unknown as CaptureNight;

function render(onMaintenance: ((telescopeId: string) => void) | null) {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  act(() => root.render(
    <ThemeProvider><MemoryRouter><CaptureLogPanel nights={[night]} objectId="M31" onMaintenance={onMaintenance} /></MemoryRouter></ThemeProvider>,
  ));
  const button = [...host.querySelectorAll('button')].find(b => b.textContent === 'Log maintenance…');
  return { button, done: () => { act(() => root.unmount()); host.remove(); } };
}

describe('maintenance from a night\'s telescope log', () => {
  it('logs it for the rig whose log it is', () => {
    const onMaintenance = vi.fn();
    const { button, done } = render(onMaintenance);
    act(() => button!.click());
    expect(onMaintenance).toHaveBeenCalledWith('rig-2');
    done();
  });

  it('is not offered to a viewer', () => {
    const { button, done } = render(null);
    expect(button).toBeUndefined();
    done();
  });
});
