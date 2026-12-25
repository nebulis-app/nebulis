// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import type { NativeImagingState } from '../../src/lib/api/seestarControl';
import { NativeImaging } from '../../src/components/telescopeControl/NativeImaging';
import { NATIVE_IMAGING_KEY } from '../../src/components/telescopeControl/ops/helpers';
import { SessionHealthPanel } from '../../src/components/telescopeControl/SessionHealthPanel';
import { ConditionsStrip } from '../../src/components/telescopeControl/ConditionsStrip';
import { LastSessionLine } from '../../src/components/telescopeControl/LastSessionLine';
import type { SessionHealth, SkyConditions } from '../../src/lib/api/seestarControl';
import type { ReactElement } from 'react';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

/** A part of the page with the answer its query would get. */
function render(node: ReactElement, key: readonly unknown[], data: unknown): string {
  const client = new QueryClient();
  client.setQueryData(key, data);
  return renderToStaticMarkup(
    <ThemeProvider><QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider></ThemeProvider>,
  );
}

/** The mission card for a run in this phase, whose last check found the stack dropping frames and the mount off target. */
function card(phase: NativeImagingState['phase'], dawn = false): string {
  const running = phase === 'stacking';
  const state: NativeImagingState = {
    running, phase, message: null, target: 'NGC4631', exposureS: 20,
    startedAt: new Date(Date.now() - 3_600_000).toISOString(), endedAt: running ? null : new Date().toISOString(),
    watch: { checkedAt: new Date().toISOString(), offsetArcmin: 42, moved: true, dropping: true, dawn, stackEnded: false, trackingRestored: true, droppedFrames: 40, stackedFrames: 90 },
    stack: { stacked: 145, dropped: 30 }, planet: null,
  };
  return render(
    <NativeImaging isDark id="a" goTo={null} targetName={null} isAdmin otherBusy={false} usable recommendedLp={null} />,
    NATIVE_IMAGING_KEY('a'), state,
  );
}

describe('the run watch on the mission card', () => {
  it('warns while the run goes', () => {
    expect(card('stacking')).toContain('The stack is dropping frames');
  });

  it('blames the dawn, not a bump or clouds, once the sky is getting light', () => {
    const html = card('stacking', true);
    expect(html).toContain('The sky is getting light');
    expect(html).not.toContain('bumped');
  });

  it('says nothing once the person stopped the run', () => {
    const html = card('stopped');
    expect(html).toContain('Image something else');
    expect(html).not.toContain('The stack is dropping frames');
    expect(html).not.toContain('from the target');
    expect(html).not.toContain('Tracking had stopped');
  });

  it('keeps the warning when the telescope ended the run by itself, since it helps explain why', () => {
    expect(card('ended')).toContain('The stack is dropping frames');
  });
});

describe('the page once a run is over', () => {
  it('keeps what the run made on the Stopped card', () => {
    const html = card('stopped');
    expect(html).toContain('145 / 30');
    // 145 frames of 20 s.
    expect(html).toContain('48m');
  });

  const health: SessionHealth = {
    target: 'NGC4631', pending: 0, error: null,
    frames: [{ name: 'a.fit', at: '2026-12-22T12:28:00Z', starCount: 0, fwhm: null, elongation: null, grade: 'bad', flags: [] }],
    assessment: { status: 'poor', reasons: [{ code: 'noStars' }], baseline: null, recent: null },
    run: { status: 'watch', reasons: [{ code: 'trails', percentOfRun: 25 }], baseline: null, dawnAt: '2026-12-22T11:55:00Z' },
  };
  const panel = (ended: boolean, data: SessionHealth = health) => render(<SessionHealthPanel isDark id="a" ended={ended} />, ['seestar-health', 'a'], data);

  it('grades a finished run as a whole and says dawn came', () => {
    const html = panel(true);
    expect(html).toContain('Stars were stretched for 25% of the run');
    expect(html).toContain('The stars faded as dawn came');
    expect(html).toContain('>Watch<');
    expect(html).not.toContain('almost no stars');
  });

  it('still says how the latest frames look while the run goes, and with a server that does not grade whole runs', () => {
    expect(panel(false, { ...health, run: { ...health.run!, dawnAt: null } })).toContain('almost no stars');
    expect(panel(true, { ...health, run: undefined })).toContain('almost no stars');
  });

  it('puts fading stars down to the dawn while the run still goes', () => {
    const html = panel(false);
    expect(html).toContain('The stars are fading because the sky is getting light');
    expect(html).not.toContain('almost no stars');
  });

  it('gives a run that was all after dawn no grade, only the reason', () => {
    const html = panel(true, { ...health, run: { status: 'unknown', reasons: [], baseline: null, dawnAt: '2026-12-22T11:55:00Z' } });
    expect(html).toContain('The stars faded as dawn came');
    expect(html).not.toContain('Measuring');
  });

  it('says the dark has ended once it has', () => {
    const sky = (darkEnd: number): string => {
      const conditions: SkyConditions = {
        siteName: null, hourAt: '', cloudCover: 0, humidity: 50, temperatureC: 5, dewPointC: 0, dewMarginC: 5, dewRisk: 'none', windKmh: 5, seeing: null,
        moon: { illumination: 97, altitudeDeg: -5, up: false, separationDeg: null, verdict: null },
        units: { temperature: 'celsius', wind: 'kmh' }, darkEnd: new Date(darkEnd).toISOString(), timezone: 'America/Chicago',
      };
      return render(<ConditionsStrip isDark id="a" />, ['seestar-conditions', 'a'], conditions);
    };
    expect(sky(Date.now() + 3_600_000)).toContain('Dark until');
    expect(sky(Date.now() - 3_600_000)).toContain('Dark ended');
  });

  it('does not call the run before last the last session while the last one is being saved', () => {
    const finished = { target: 'M106', night: '2026-12-21', startedAt: '2026-12-22T09:46:00Z', endedAt: '2026-12-22T09:56:00Z', reason: 'capture' };
    const line = (open: object[]) => render(<LastSessionLine isDark id="a" onOpen={() => {}} />, ['seestar-log', 'a'], { sessions: [...open, finished] });
    expect(line([])).toContain('Last session: M106');
    expect(line([{ ...finished, target: 'NGC4631', startedAt: '2026-12-22T10:44:00Z', endedAt: null }])).toBe('');
    // A recording switched on by hand can stay open for days.
    expect(line([{ ...finished, target: null, endedAt: null, reason: 'manual' }])).toContain('Last session: M106');
  });
});
