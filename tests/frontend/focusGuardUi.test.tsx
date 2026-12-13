// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n, { loadLanguage } from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import type { FocusGuardSettings, FocusGuardState } from '../../src/lib/api/seestarControl';
import { FOCUS_GUARD_KEY, FocusGuardStatus } from '../../src/components/telescopeControl/FocusGuardStatus';
import { FocusGuardPanel } from '../../src/components/telescopeControl/ops/FocusGuardPanel';
import { FOCUS_GUARD_SETTINGS_KEY } from '../../src/components/telescopeControl/ops/helpers';
import { DewHeaterPanel } from '../../src/components/telescopeControl/ops/DewHeaterPanel';
import { DEW_HEATER_SETTINGS_KEY } from '../../src/components/telescopeControl/ops/helpers';
import type { DewHeaterSettings } from '../../src/lib/api/seestarControl';
import { NativeImaging } from '../../src/components/telescopeControl/NativeImaging';
import { TonightsPlan } from '../../src/components/telescopeControl/TonightsPlan';

beforeAll(async () => { await i18n.changeLanguage('en'); });
afterEach(async () => { await i18n.changeLanguage('en'); });

function render(node: ReactElement, seed?: (client: QueryClient) => void): string {
  const client = new QueryClient();
  seed?.(client);
  return renderToStaticMarkup(<ThemeProvider><MemoryRouter><QueryClientProvider client={client}>{node}</QueryClientProvider></MemoryRouter></ThemeProvider>);
}

const off: FocusGuardState = {
  enabled: false, mode: 'run', phase: 'off', stoppedReason: null, resumed: false, baselineFwhm: null, recentFwhm: null, percentSofter: null, cloudy: false, hold: null,
  frames: { have: 0, need: 8 }, refocusCount: 0, lastRefocusAt: null, lastRefocusPercent: null, lastRefocusHelped: null, attempt: 0, nextAttemptAt: null, warning: null,
};
const status = (guard: Partial<FocusGuardState>, stacking = true) => render(
  <FocusGuardStatus isDark id="a" isAdmin stacking={stacking} />,
  client => client.setQueryData(FOCUS_GUARD_KEY('a'), { ...off, ...guard }),
);

describe('the focus guard on the mission card', () => {
  it('offers the switch, unticked, while a stack runs and the guard is off', () => {
    const html = status({});
    expect(html).toContain('Auto refocus');
    expect(html).not.toContain('checked');
  });

  it('says nothing when there is no stack and no guard', () => {
    expect(status({}, false)).toBe('');
  });

  it('says what it is doing at each step', () => {
    expect(status({ enabled: true, phase: 'collecting', frames: { have: 3, need: 8 } })).toContain('learning the star size (3 of 8 frames)');
    expect(status({ enabled: true, phase: 'watching', baselineFwhm: 2, recentFwhm: 2.2 })).toContain('Stars are 2.2 px; the sharpest so far was 2 px');
    expect(status({ enabled: true, phase: 'watching', cloudy: true, baselineFwhm: 2, recentFwhm: 3 })).toContain('holding off: fewer stars');
    expect(status({ enabled: true, phase: 'refocusing', attempt: 2 }, false)).toContain('Stopped to refocus. Try 2.');
  });

  it('shows the reason, as an alert, when it gave up and left the telescope stopped', () => {
    const html = status({ enabled: true, phase: 'stopped', stoppedReason: 'noStars' }, false);
    expect(html).toContain('no stars found, probably cloud. Imaging is stopped.');
    expect(html).toContain('role="alert"');
  });

  it('says when it gave up but started imaging again on the old focus', () => {
    const html = status({ enabled: true, phase: 'stopped', stoppedReason: 'noStars', resumed: true });
    expect(html).toContain('Imaging started again on the old focus');
    expect(html).not.toContain('Imaging is stopped');
  });

  it('says why it is not refocusing when stars are bigger for another reason', () => {
    expect(status({ enabled: true, phase: 'watching', hold: 'seeing', baselineFwhm: 2, recentFwhm: 2.6 })).toContain('has not changed temperature');
    expect(status({ enabled: true, phase: 'watching', hold: 'trails', baselineFwhm: 2, recentFwhm: 2.6 })).toContain('Stars are stretched');
  });

  it('warns, as an alert, when it cannot see the night', () => {
    for (const [warning, text] of [['noFrames', 'cannot see any frames'], ['stalled', 'No new frames for a while'], ['shareUnreadable', 'cannot read the telescope']] as const) {
      const html = status({ enabled: true, phase: 'collecting', warning });
      expect(html).toContain(text);
      expect(html).toContain('role="alert"');
    }
  });

  it('says when the last refocus did not make the stars smaller', () => {
    expect(status({ enabled: true, phase: 'watching', lastRefocusHelped: false, baselineFwhm: 2, recentFwhm: 2 })).toContain('did not make the stars smaller');
    expect(status({ enabled: true, phase: 'watching', lastRefocusHelped: true, baselineFwhm: 2, recentFwhm: 2 })).not.toContain('did not make the stars smaller');
  });

  it('reports refocuses already done', () => {
    const html = status({ enabled: true, phase: 'watching', refocusCount: 2, lastRefocusAt: '2026-11-14T02:10:00Z', lastRefocusPercent: 31, baselineFwhm: 2, recentFwhm: 2 });
    expect(html).toContain('Refocused 2 times');
    expect(html).toContain('31% bigger');
  });

  it('is in the start form as a tick box, off until someone ticks it', () => {
    const html = render(<NativeImaging isDark id="a" goTo={{ ra: 9.9, dec: 69.1, name: 'M81' }} targetName={null} isAdmin otherBusy={false} usable recommendedLp={null} />);
    expect(html).toContain('Auto refocus');
    expect(html).not.toMatch(/checked=""[^>]*>[^<]*<span[^>]*>[^<]*Refocus/);
  });

  it('is not offered for the Moon, the Sun or a planet', () => {
    const html = render(<NativeImaging isDark id="a" goTo={{ ra: 4.14, dec: 20.8, name: 'Uranus', solarBody: 'uranus' }} targetName={null} isAdmin otherBusy={false} usable recommendedLp={null} />);
    expect(html).not.toContain('Auto refocus');
  });
});

describe('the focus guard in Setup', () => {
  const defaults = { softerPercent: 25, confirmFrames: 3, cooldownMin: 20, maxRefocuses: 4, retries: 3, retryWaitMin: 2, maxRecoveryMin: 30 };
  const limits = {
    softerPercent: { min: 10, max: 100 }, confirmFrames: { min: 2, max: 8 }, cooldownMin: { min: 5, max: 120 }, maxRefocuses: { min: 1, max: 10 },
    retries: { min: 0, max: 8 }, retryWaitMin: { min: 1, max: 15 }, maxRecoveryMin: { min: 5, max: 90 },
  };
  const settings = (config: Partial<typeof defaults>, canEdit = true) => render(
    <FocusGuardPanel isDark id="a" canEdit={canEdit} />,
    client => client.setQueryData(FOCUS_GUARD_SETTINGS_KEY('a'), { config: { ...defaults, ...config }, defaults, limits } satisfies FocusGuardSettings),
  );

  it('shows every setting with its value, in plain words, under three headings', () => {
    const html = settings({ softerPercent: 40, retries: 5 });
    for (const heading of ['When to refocus', 'If the focus fails', 'Limits']) expect(html).toContain(heading);
    for (const label of ['Stars this much bigger', 'Frames compared', 'Wait between refocuses', 'Retries', 'First wait before a retry', 'Give up after', 'Most refocuses per run']) {
      expect(html).toContain(label);
    }
    expect(html).toMatch(/aria-label="Stars this much bigger"[^>]*value="40"/);
    expect(html).toMatch(/aria-label="Retries"[^>]*value="5"/);
  });

  it('gives each box the allowed range, so the browser keeps to it too', () => {
    expect(settings({})).toMatch(/min="10"[^>]*max="100"[^>]*aria-label="Stars this much bigger"|aria-label="Stars this much bigger"[^>]*min="10"/);
  });

  it('lets a viewer read the numbers but not change them, and only offers the reset when something differs', () => {
    const viewer = settings({ retries: 5 }, false);
    expect(viewer).toContain('Only an admin can change these.');
    expect(viewer).not.toContain('Back to defaults');
    expect(settings({ retries: 5 })).toContain('Back to defaults');
    expect(settings({})).toMatch(/<button[^>]*disabled=""[^>]*>Back to defaults/);
  });

  it('has the same text in every language, with no raw keys left', async () => {
    for (const lang of ['de', 'es', 'fr', 'nl', 'it', 'pl', 'pt']) {
      await loadLanguage(lang);
      const html = settings({}) + status({ enabled: true, phase: 'stopped', stoppedReason: 'noStars' }, false);
      expect(html, lang).not.toMatch(/telescopeControl\.[a-zA-Z]/);
      expect(html, lang).not.toContain('{{');
      expect(html, lang).not.toContain('Stars this much bigger');
    }
  });
});

describe('the focus guard on a telescope plan', () => {
  const view = (name: string) => ({
    name: 'Nebulis plan', date: '2026.11.14', autofocus: false, goHomeWhenDone: false, currentIndex: 0,
    targets: [{ index: 0, name, objectId: null, status: 'now', firmwareState: 'working', lightPollutionFilter: false, startMinute: 1480, durationMinutes: 80, stackedFrames: 12, integrationSeconds: 360, altitudeNow: 60, rising: false }],
  });
  const card = (plan: { state: string }, guard: Partial<FocusGuardState> | null) => render(
    <TonightsPlan isDark isAdmin telescopeId="a" keyPresent />,
    client => {
      client.setQueryData(['telescope-plan', 'a'], { ...plan, plan: {}, view: view('Salt and Pepper') });
      if (guard) client.setQueryData(FOCUS_GUARD_KEY('a'), { ...off, mode: 'plan', ...guard });
    },
  );

  it('says nothing about focus when no guard is watching the plan', () => {
    const html = card({ state: 'working' }, null);
    expect(html).toContain('Salt and Pepper');
    expect(html).not.toContain('Auto refocus');
  });

  it('says it is watching the plan, without a switch: the choice is made when the plan is sent', () => {
    const html = card({ state: 'working' }, { enabled: true, phase: 'watching', baselineFwhm: 2, recentFwhm: 2.1 });
    expect(html).toContain('Auto refocus is on. Stars are 2.1 px');
    expect(html).not.toContain('type="checkbox"');
  });

  it('keeps showing the plan while the guard has it stopped to refocus, and says so', () => {
    const html = card({ state: 'cancel' }, { enabled: true, phase: 'refocusing', attempt: 1 });
    expect(html).toContain('Salt and Pepper');
    expect(html).toContain('Stopped to refocus. Try 1.');
  });

  it('says why when the guard gave up on a plan it stopped, even though no plan is running', () => {
    const html = card({ state: 'cancel' }, { enabled: true, phase: 'stopped', stoppedReason: 'restartFailed' });
    expect(html).toContain('did not start again');
    expect(html).toContain('role="alert"');
  });

  it('shows the guard of a run, not a plan, only on the mission card', () => {
    const html = card({ state: 'working' }, { enabled: true, mode: 'run', phase: 'watching', baselineFwhm: 2, recentFwhm: 2.1 });
    expect(html).not.toContain('Auto refocus is on');
  });

  it('warns about what a plan restart does when the guard reports a refocus', () => {
    const html = card({ state: 'working' }, { enabled: true, phase: 'watching', refocusCount: 1, lastRefocusAt: '2026-11-15T07:10:00Z', lastRefocusPercent: 31, baselineFwhm: 2, recentFwhm: 2 });
    expect(html).toContain('Refocused 1 time');
  });
});

describe('the dew heater numbers in Setup', () => {
  const defaults = { onMarginC: 3, offMarginC: 5, lookAheadMin: 45, minOnMin: 30, batteryFloorPercent: 15, offOnArmClose: true };
  const limits = {
    onMarginC: { min: 0, max: 10 }, offMarginC: { min: 1, max: 15 }, lookAheadMin: { min: 0, max: 180 }, minOnMin: { min: 0, max: 120 }, batteryFloorPercent: { min: 0, max: 80 },
  };
  const dew = (config: Partial<typeof defaults>, canEdit = true, celsius = false) => render(
    <DewHeaterPanel isDark id="a" canEdit={canEdit} />,
    client => {
      client.setQueryData(DEW_HEATER_SETTINGS_KEY('a'), { config: { ...defaults, ...config }, defaults, limits } as unknown as DewHeaterSettings);
      if (celsius) client.setQueryData(['settings'], { temperatureUnit: 'celsius' });
    },
  );

  it('folds the numbers under one summary line, with every label inside', () => {
    const html = dew({});
    expect(html).toContain('<details');
    for (const label of ['Heat when this close to dew', 'Stop when this far from dew', 'Look ahead', 'Least time on', 'Battery floor']) expect(html).toContain(label);
    for (const heading of ['When to heat', 'Limits']) expect(html).toContain(heading);
  });

  it('shows a gap in Fahrenheit as helper text while the field keeps its Celsius unit', () => {
    const html = dew({ onMarginC: 3 });
    expect(html).toContain('(5.4°F)');
    expect(html).toMatch(/aria-label="Heat when this close to dew"[^>]*value="3"/);
    expect(dew({ onMarginC: 3 }, true, true)).not.toContain('°F)');
  });

  it('lets a viewer read the numbers but not change them, and only offers the reset when something differs', () => {
    const viewer = dew({ lookAheadMin: 60 }, false);
    expect(viewer).toContain('Only an admin can change these.');
    expect(viewer).not.toContain('Back to defaults');
    expect(dew({ lookAheadMin: 60 })).toContain('Back to defaults');
    expect(dew({})).toMatch(/<button[^>]*disabled=""[^>]*>Back to defaults/);
  });

  it('survives an answer without its three parts', () => {
    const html = render(<DewHeaterPanel isDark id="a" canEdit />, client => client.setQueryData(DEW_HEATER_SETTINGS_KEY('a'), { config: undefined }));
    expect(html).toContain('Dew heater');
    expect(html).not.toContain('Heat when this close to dew');
    expect(html).not.toContain('Loading');
  });
});
