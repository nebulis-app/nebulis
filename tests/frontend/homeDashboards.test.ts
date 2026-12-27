// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { BUILT_IN_DASHBOARD_LAYOUTS, HOME_DEFAULT_LAYOUT, HOME_LAYOUT_KEY, loadHomeLayout, sameLayout, type PlacedHomeWidget } from '../../src/components/home/homeWidgets';
import {
  HOME_DASHBOARDS_KEY, HOME_DASHBOARDS_MAX, addDashboard, availableBuiltInDashboards, hasControlScope, loadHomeBoard, saveHomeBoard, dashboardLayout, deleteDashboard, isModified, loadDashboardState,
  nameTaken, needsNameOnDone, overwriteDashboard, unusedName, parseDashboards, renameDashboard, serializeDashboards, type DashboardState,
} from '../../src/components/home/homeDashboards';
import en from '../../src/locales/en/home.json';

const mine: PlacedHomeWidget[] = [{ type: 'forecast', size: { w: 6, h: 2 } }, { type: 'moon', size: { w: 3, h: 2 } }];
const start: DashboardState = { active: 'tonight', saved: [] };

describe('Home dashboards', () => {
  beforeEach(() => localStorage.clear());

  it('ships the three built-ins, with Tonight as the default', () => {
    expect(Object.keys(BUILT_IN_DASHBOARD_LAYOUTS)).toEqual(['tonight', 'photo', 'imaging']);
    expect(HOME_DEFAULT_LAYOUT).toBe(BUILT_IN_DASHBOARD_LAYOUTS.tonight);
    for (const id of Object.keys(BUILT_IN_DASHBOARD_LAYOUTS)) expect(typeof (en.board.dashboards as Record<string, string>)[id], id).toBe('string');
  });

  it('moves an untouched first Tonight board to the one without a second next clear night, and leaves an arranged one alone', () => {
    const w = (type: PlacedHomeWidget['type'], width: number, h: number): PlacedHomeWidget => ({ type, size: { w: width, h } });
    const shipped = [w('forecast', 6, 2), w('bestWindow', 3, 2), ...BUILT_IN_DASHBOARD_LAYOUTS.tonight.slice(1)];
    localStorage.setItem(HOME_LAYOUT_KEY, JSON.stringify(shipped));
    expect(loadHomeLayout()).toEqual(HOME_DEFAULT_LAYOUT);

    const arranged = [...shipped.slice(0, -1)];
    localStorage.setItem(HOME_LAYOUT_KEY, JSON.stringify(arranged));
    expect(loadHomeLayout()).toEqual(arranged);
  });

  it('offers Telescope only with a configured Seestar, and hides nothing until the telescopes are known', () => {
    expect(availableBuiltInDashboards(true)).toEqual(['tonight', 'photo', 'imaging']);
    expect(availableBuiltInDashboards(undefined)).toEqual(['tonight', 'photo', 'imaging']);
    expect(availableBuiltInDashboards(false)).toEqual(['tonight', 'photo']);
    expect(hasControlScope([])).toBe(false);
    expect(hasControlScope([{ kind: 'seestar-s50', configured: false }])).toBe(false);
    expect(hasControlScope([{ kind: 'dwarf-3', configured: true }])).toBe(false);
    expect(hasControlScope([{ kind: 'dwarf-3', configured: true }, { kind: 'seestar-s30-pro', configured: true }])).toBe(true);
  });

  it('gives each built-in its own job: Tonight is the sky, Gallery the pictures, neither needs a telescope', () => {
    const tonight = BUILT_IN_DASHBOARD_LAYOUTS.tonight.map(w => w.type);
    const gallery = BUILT_IN_DASHBOARD_LAYOUTS.photo.map(w => w.type);
    expect(tonight.filter(t => gallery.includes(t))).toEqual([]);
    for (const needsScope of ['control', 'rigCare'] as const) {
      expect(tonight).not.toContain(needsScope);
      expect(gallery).not.toContain(needsScope);
    }
    for (const sky of ['forecast', 'moon', 'shoot', 'weather', 'timeline'] as const) expect(gallery).not.toContain(sky);
  });

  it('builds Telescope around the scope, not the sky widgets Tonight already has', () => {
    const types = BUILT_IN_DASHBOARD_LAYOUTS.imaging.map(w => w.type);
    expect(types.slice(0, 2)).toEqual(['control', 'rigCare']);
    for (const sky of ['forecast', 'catalog', 'events', 'iss', 'processing'] as const) expect(types).not.toContain(sky);
  });

  it('opens a built-in as a copy, so editing the board never changes it', () => {
    const copy = dashboardLayout(start, 'photo');
    expect(copy).toEqual(BUILT_IN_DASHBOARD_LAYOUTS.photo);
    copy![0].size.w = 1;
    expect(BUILT_IN_DASHBOARD_LAYOUTS.photo[0].size.w).toBe(6);
    expect(dashboardLayout(start, 'nope')).toBeNull();
  });

  it('knows when the board differs from the dashboard it came from', () => {
    expect(isModified(start, BUILT_IN_DASHBOARD_LAYOUTS.tonight)).toBe(false);
    expect(isModified(start, mine)).toBe(true);
    expect(isModified({ active: null, saved: [] }, mine)).toBe(false);
  });

  it('asks for a name on Done only for a changed built-in with room to save', () => {
    expect(needsNameOnDone(start, mine)).toBe(true);
    expect(needsNameOnDone(start, BUILT_IN_DASHBOARD_LAYOUTS.tonight)).toBe(false);
    const own = addDashboard(start, 'A', mine);
    expect(needsNameOnDone(own, BUILT_IN_DASHBOARD_LAYOUTS.photo)).toBe(false);
    expect(needsNameOnDone({ active: null, saved: [] }, mine)).toBe(false);
    let full = start;
    for (let i = 0; i < HOME_DASHBOARDS_MAX; i += 1) full = addDashboard(full, `D${i}`, mine);
    expect(needsNameOnDone({ ...full, active: 'tonight' }, mine)).toBe(false);
  });

  it('numbers a suggested name that is already taken', () => {
    expect(unusedName(start, 'Tonight copy')).toBe('Tonight copy');
    const one = addDashboard(start, 'Tonight copy', mine);
    expect(unusedName(one, 'Tonight copy')).toBe('Tonight copy 2');
    const long = addDashboard(start, 'x'.repeat(40), mine);
    expect(unusedName(long, 'x'.repeat(40))).toBe(`${'x'.repeat(38)} 2`);
  });

  it('saves as a new dashboard that becomes the active one', () => {
    const next = addDashboard(start, '  Night   rig ', mine);
    expect(next.saved).toHaveLength(1);
    expect(next.saved[0].name).toBe('Night rig');
    expect(next.active).toBe(next.saved[0].id);
    expect(isModified(next, mine)).toBe(false);
  });

  it('overwrites, renames and deletes a saved dashboard', () => {
    const one = addDashboard(start, 'A', mine);
    const id = one.saved[0].id;
    const changed: PlacedHomeWidget[] = [{ type: 'moon', size: { w: 4, h: 3 } }];
    expect(overwriteDashboard(one, id, changed).saved[0].layout).toEqual(changed);
    expect(renameDashboard(one, id, 'B').saved[0].name).toBe('B');
    const gone = deleteDashboard(one, id);
    expect(gone.saved).toEqual([]);
    expect(gone.active).toBeNull();
  });

  it('refuses a name another dashboard already has, ignoring case', () => {
    const one = addDashboard(start, 'Night rig', mine);
    expect(nameTaken(one, 'night RIG')).toBe(true);
    expect(nameTaken(one, 'night rig', one.saved[0].id)).toBe(false);
  });

  it('round-trips through its stored form, and keeps it small', () => {
    let state = start;
    for (let i = 0; i < HOME_DASHBOARDS_MAX; i++) state = addDashboard(state, `Dashboard ${i}`, BUILT_IN_DASHBOARD_LAYOUTS.photo);
    const raw = serializeDashboards(state);
    expect(raw.length).toBeLessThan(10_000);
    expect(parseDashboards(raw)).toEqual(state);
  });

  it('drops anything unusable when reading', () => {
    expect(parseDashboards('not json')).toEqual({ active: null, saved: [] });
    const raw = JSON.stringify({
      a: 'gone',
      s: [
        { i: 'ok', n: 'Fine', l: [['moon', 3, 2], ['nonsense', 1, 1], ['moon', 4, 2]] },
        { i: 'ok', n: 'Same id', l: [['moon', 3, 2]] },
        { i: 'tonight', n: 'Takes a built-in id', l: [['moon', 3, 2]] },
        { i: 'blank', n: '   ', l: [['moon', 3, 2]] },
        { i: 'bad', n: 'No layout' },
      ],
    });
    const parsed = parseDashboards(raw);
    expect(parsed.active).toBeNull();
    expect(parsed.saved.map(d => d.id)).toEqual(['ok']);
    expect(parsed.saved[0].layout).toEqual([{ type: 'moon', size: { w: 3, h: 2 } }]);
  });

  it('caps what it reads at ten', () => {
    const s = Array.from({ length: 14 }, (_, i) => ({ i: `d${i}`, n: `N${i}`, l: [['moon', 3, 2]] }));
    expect(parseDashboards(JSON.stringify({ a: null, s })).saved).toHaveLength(HOME_DASHBOARDS_MAX);
  });

  describe('at page load', () => {
    it('starts a new user on Tonight', () => {
      expect(loadDashboardState(HOME_DEFAULT_LAYOUT, false, 'My dashboard')).toEqual({ active: 'tonight', saved: [] });
    });

    it('keeps a layout arranged before dashboards existed as a dashboard of its own', () => {
      const state = loadDashboardState(mine, true, 'My dashboard');
      expect(state.saved.map(d => d.name)).toEqual(['My dashboard']);
      expect(state.active).toBe(state.saved[0].id);
      expect(sameLayout(state.saved[0].layout, mine)).toBe(true);
    });

    it('recognizes a stored layout that is exactly a built-in', () => {
      expect(loadDashboardState(BUILT_IN_DASHBOARD_LAYOUTS.imaging, true, 'x')).toEqual({ active: 'imaging', saved: [] });
    });

    it('prefers what is already stored', () => {
      const stored = addDashboard(start, 'Kept', mine);
      localStorage.setItem(HOME_DASHBOARDS_KEY, serializeDashboards(stored));
      expect(loadDashboardState(HOME_DEFAULT_LAYOUT, true, 'x')).toEqual(stored);
    });
  });
});

describe('what the board stores', () => {
  beforeEach(() => localStorage.clear());

  // A stored copy of a built-in would freeze it: the next release's widgets would not arrive, and the board would read as Modified.
  it('keeps no copy of an untouched built-in, so a newer version of it shows up', () => {
    saveHomeBoard(BUILT_IN_DASHBOARD_LAYOUTS.photo, { active: 'photo', saved: [] });
    expect(localStorage.getItem(HOME_LAYOUT_KEY)).toBeNull();
  });

  it('drops an older copy once the board is back to the built-in', () => {
    saveHomeBoard(mine, start);
    saveHomeBoard(BUILT_IN_DASHBOARD_LAYOUTS.tonight, start);
    expect(localStorage.getItem(HOME_LAYOUT_KEY)).toBeNull();
  });

  it('keeps a changed built-in, a saved dashboard and a layout with no dashboard', () => {
    for (const state of [start, addDashboard(start, 'Mine', mine), { active: null, saved: [] }]) {
      localStorage.clear();
      saveHomeBoard(mine, state);
      expect(JSON.parse(localStorage.getItem(HOME_LAYOUT_KEY)!)).toEqual(mine);
    }
  });

  it('opens the active built-in when there is no stored copy', () => {
    localStorage.setItem(HOME_DASHBOARDS_KEY, serializeDashboards({ active: 'photo', saved: [] }));
    expect(loadHomeBoard('Migrated').layout).toEqual(BUILT_IN_DASHBOARD_LAYOUTS.photo);
  });

  it('starts a new install on Tonight', () => {
    expect(loadHomeBoard('Migrated')).toEqual({ layout: BUILT_IN_DASHBOARD_LAYOUTS.tonight, dashboards: start });
  });
});
