// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '../../src/i18n';
import { PlannerSection } from '../../src/components/settings/PlannerSection';
import {
  DEFAULT_PLANNER_PREFERENCES,
  plannerPreferencesForRequest,
  readPlanMyNightChoices,
  readPlannerPreferences,
  resetPlannerPreferences,
  savePlanMyNightChoices,
  savePlannerPreferences,
} from '../../src/lib/plannerPreferences';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => { await i18n.changeLanguage('en'); });
afterEach(() => localStorage.clear());

describe('planner preferences (Settings → Planner)', () => {
  it('reads defaults when nothing is saved, and drops values it does not know', () => {
    expect(readPlannerPreferences()).toEqual(DEFAULT_PLANNER_PREFERENCES);
    localStorage.setItem('planner.preferences', JSON.stringify({ moonTolerance: 'strict', framing: 'sideways', avoidMeridian: 'yes' }));
    expect(readPlannerPreferences()).toEqual({ ...DEFAULT_PLANNER_PREFERENCES, moonTolerance: 'strict' });
    localStorage.setItem('planner.preferences', '{not json');
    expect(readPlannerPreferences()).toEqual(DEFAULT_PLANNER_PREFERENCES);
  });

  it('sends only what differs from the default, and never the browser-only choice', () => {
    expect(plannerPreferencesForRequest(DEFAULT_PLANNER_PREFERENCES)).toBeUndefined();
    expect(plannerPreferencesForRequest({ ...DEFAULT_PLANNER_PREFERENCES, goalsBy: 'snr', rememberChoices: true }))
      .toEqual({ goalsBy: 'snr' });
  });

  it('stores nothing for the defaults, and Restore defaults forgets everything', () => {
    savePlannerPreferences({ ...DEFAULT_PLANNER_PREFERENCES, wellKnown: 'none', rememberChoices: true });
    savePlanMyNightChoices({ splitMode: 'count', minutesPerObject: 60, objectCount: 3, focus: 'galaxies', unimagedOnly: true, avoidClouds: false, maxCloudCover: 40, favorGoals: false });
    expect(readPlanMyNightChoices()).toMatchObject({ splitMode: 'count', focus: 'galaxies', maxCloudCover: 40 });
    resetPlannerPreferences();
    expect(localStorage.getItem('planner.preferences')).toBeNull();
    expect(localStorage.getItem('planner.planMyNightChoices')).toBeNull();
    savePlannerPreferences(DEFAULT_PLANNER_PREFERENCES);
    expect(localStorage.getItem('planner.preferences')).toBeNull();
  });

  it('remembers Plan My Night choices by default', () => {
    savePlanMyNightChoices({ splitMode: 'count', minutesPerObject: 60, objectCount: 3, focus: 'nebulas', unimagedOnly: false, avoidClouds: true, maxCloudCover: 60, favorGoals: true });
    expect(readPlanMyNightChoices()).toMatchObject({ splitMode: 'count', focus: 'nebulas' });
  });

  it('keeps no Plan My Night choices once that is turned off', () => {
    savePlannerPreferences({ ...DEFAULT_PLANNER_PREFERENCES, rememberChoices: false });
    savePlanMyNightChoices({ splitMode: 'count', minutesPerObject: 60, objectCount: 3, focus: 'all', unimagedOnly: false, avoidClouds: true, maxCloudCover: 60, favorGoals: true });
    expect(localStorage.getItem('planner.planMyNightChoices')).toBeNull();
    expect(readPlanMyNightChoices()).toBeNull();
  });
});

describe('PlannerSection', () => {
  let root: Root;
  let host: HTMLDivElement;
  const render = () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(<PlannerSection isDark />));
  };
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  const group = (name: string) => host.querySelector(`[role="group"][aria-label="${name}"]`)!;
  const button = (scope: Element, label: string) =>
    [...scope.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;

  it('shows the defaults, saves a change at once, and puts it back with Restore defaults', () => {
    render();
    const restore = button(host, 'Restore defaults');
    expect(restore.disabled).toBe(true);
    expect(button(group('Judge goals by'), 'Time').getAttribute('aria-pressed')).toBe('true');

    act(() => button(group('Judge goals by'), 'Signal-to-noise').click());
    expect(readPlannerPreferences().goalsBy).toBe('snr');
    expect(button(group('Judge goals by'), 'Signal-to-noise').getAttribute('aria-pressed')).toBe('true');
    expect(button(host, 'Restore defaults').disabled).toBe(false);

    act(() => button(host, 'Restore defaults').click());
    expect(readPlannerPreferences()).toEqual(DEFAULT_PLANNER_PREFERENCES);
    expect(button(group('Judge goals by'), 'Time').getAttribute('aria-pressed')).toBe('true');
  });

  it('names every segmented group, so a screen reader can tell the rows apart', () => {
    render();
    const names = [...host.querySelectorAll('[role="group"]')].map(g => g.getAttribute('aria-label'));
    expect(names).toEqual(['Goal weight', 'Judge goals by', 'Moon', 'New objects or more data', 'Well-known objects', 'Framing']);
  });
});
