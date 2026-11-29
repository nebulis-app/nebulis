// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18n from '../../src/i18n';
import type { CenteringState } from '../../src/lib/api/seestarControl';
import { CenteringProgress } from '../../src/components/telescopeControl/CentringProgress';

beforeAll(async () => { await i18n.changeLanguage('en'); });

const base: CenteringState = {
  running: true, mode: 'centre', phase: 'slewing', round: 1, maxRounds: 4, steps: [], centred: null, message: null, startedAt: null, frame: null,
};
const html = (patch: Partial<CenteringState>) => renderToStaticMarkup(<CenteringProgress isDark centering={{ ...base, ...patch }} />);
const step = (offsetArcsec: number) => ({ solved: { raDeg: 0, decDeg: 0 }, error: { eastArcsec: offsetArcsec, northArcsec: 0, totalArcsec: offsetArcsec } });

describe('centering progress', () => {
  it('says the telescope is slewing before any picture has been solved', () => {
    const out = html({});
    expect(out).toContain('Slewing to the target.');
    expect(out).toMatch(/aria-current="step"[^>]*>.*Slewing/);
  });

  it('names the offset while it adjusts the aim', () => {
    const out = html({ steps: [step(660)] });
    expect(out).toContain('11.0\u2032 off target. Adjusting the aim (round 2 of 4).');
  });

  it('says it is solving, and when it is centered', () => {
    expect(html({ phase: 'solving' })).toContain('Solving the picture');
    expect(html({ running: false, phase: 'done', centred: true, steps: [step(30)] })).toContain('Centered on the target, within 30\u2033.');
  });

  it('says why it stopped', () => {
    expect(html({ running: false, phase: 'failed', message: 'no stars' })).toContain('Centering failed: no stars');
    expect(html({ running: false, phase: 'cancelled' })).toContain('Centering was canceled.');
  });

  it('follows the scope\'s own centering: slewing, solving, adjusting, centered, with no picture step', () => {
    const native = { native: true, corrections: 0 } as const;
    const slewing = html({ ...native });
    expect(slewing).toContain('Slewing to the target.');
    expect(slewing).not.toContain('Taking picture');
    expect(html({ ...native, phase: 'solving' })).toContain('Solving to check where the telescope points.');
    const adjusting = html({ ...native, corrections: 1 });
    expect(adjusting).toContain('Adjusting the aim (correction 1).');
    expect(adjusting).toMatch(/aria-current="step"[^>]*>.*Adjusting/);
    expect(html({ ...native, running: false, phase: 'done', centred: true })).toContain('Centered on the target.');
  });

  it('shows nothing before a job has started', () => {
    expect(html({ phase: 'idle', running: false })).toBe('');
  });
});
