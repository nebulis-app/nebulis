// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import i18n from '../../src/i18n';
import type { ScopeTelemetry } from '../../src/lib/api/seestarScope';
import { FrameChip, RunSteps, StageBanner } from '../../src/components/telescopeControl/RunOverlays';

beforeAll(async () => { await i18n.changeLanguage('en'); });

const render = (node: ReactElement) => renderToStaticMarkup(node);

/** Only the parts the overlays read. */
const telemetry = (over: Record<string, unknown> = {}): ScopeTelemetry => ({
  pointing: { raHours: 5.5, decDeg: 20, altDeg: 40, azDeg: 100 },
  focusers: { main: { state: 'moving', position: 976, max: 2600 }, wide: null },
  solve: null,
  ...over,
} as unknown as ScopeTelemetry);

describe('StageBanner', () => {
  it('says how far a slew has to go', () => {
    const html = render(<StageBanner stage="slewing" target="M81" telemetry={telemetry()} destination={{ ra: 5.5, dec: 50 }} refocus={null} />);
    expect(html).toContain('Moving to M81');
    expect(html).toContain('30° to go');
  });
  it('still names the move when the destination is not known (a go to sent from the Seestar app)', () => {
    const html = render(<StageBanner stage="slewing" target="M81" telemetry={telemetry()} destination={null} refocus={null} />);
    expect(html).toContain('Moving to M81');
    expect(html).not.toContain('to go');
  });
  it('shows the focuser position and a bar while focusing', () => {
    const html = render(<StageBanner stage="focusing" target={null} telemetry={telemetry()} destination={null} refocus={null} />);
    expect(html).toContain('Autofocusing');
    expect(html).toContain('Focuser at 976 of 2600');
    expect(html).toContain('width:38%');
  });
  it('says why the focus guard is refocusing', () => {
    const html = render(<StageBanner stage="focusing" target={null} telemetry={telemetry()} destination={null} refocus={{ percent: 30.4 }} />);
    expect(html).toContain('Refocusing: stars grew 30%');
  });
  it('names the other steps', () => {
    expect(render(<StageBanner stage="solving" target="M81" telemetry={telemetry()} destination={null} refocus={null} />)).toContain('Plate solving');
    expect(render(<StageBanner stage="darks" target={null} telemetry={telemetry()} destination={null} refocus={null} />)).toContain('Taking dark frames');
    expect(render(<StageBanner stage="arm" target={null} telemetry={telemetry()} destination={null} refocus={null} />)).toContain('Opening the arm');
  });
});

describe('FrameChip', () => {
  it('shows the frame count and the time to the next', () => {
    const html = render(<FrameChip stacked={108} dropped={2} exposureS={10} />);
    expect(html).toContain('Frame 108');
    expect(html).toMatch(/next in \d+ s/);
  });
  it('shows nothing without a stack', () => {
    expect(render(<FrameChip stacked={null} dropped={null} exposureS={null} />)).toBe('');
  });
});

describe('RunSteps', () => {
  it('lights the current step and checks the ones before it', () => {
    const html = render(<RunSteps current="solve" />);
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="step"[^>]*>[^<]*<span[^>]*><\/span>Solve/);
    for (const label of ['Arm', 'Go to', 'Solve', 'Focus', 'Stack']) expect(html).toContain(label);
    // Arm and Go to are done.
    expect(html.match(/lucide-check/g)).toHaveLength(2);
  });
});
