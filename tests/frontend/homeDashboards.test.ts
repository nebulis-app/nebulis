// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { BUILT_IN_DASHBOARD_LAYOUTS, HOME_DEFAULT_LAYOUT, HOME_LAYOUT_KEY, loadHomeLayout, sameLayout, type BuiltInDashboardId, type PlacedHomeWidget } from '../../src/components/home/homeWidgets';
import {
  HOME_DASHBOARDS_KEY, HOME_DASHBOARDS_MAX, addDashboard, availableBuiltInDashboards, hasControlScope, loadHomeBoard, saveHomeBoard, dashboardLayout, deleteDashboard, isModified, loadDashboardState,
  nameTaken, overwriteDashboard, unusedName, parseDashboards, renameDashboard, serializeDashboards, doneAction, duplicateDashboard, settleDashboards, type DashboardState,
} from '../../src/components/home/homeDashboards';
import en from '../../src/locales/en/home.json';

const mine: PlacedHomeWidget[] = [{ type: 'forecast', size: { w: 6, h: 2 } }, { type: 'moon', size: { w: 3, h: 2 } }];
const start: DashboardState = { active: 'tonight', saved: [] };
const other: PlacedHomeWidget[] = [{ type: 'moon', size: { w: 4, h: 3 } }];
const copyName = (id: BuiltInDashboardId | null) => (id ? `${(en.board.dashboards as Record<string, string>)[id]} copy` : 'My dashboard');

/** `count` dashboards named D0, D1… with `active` open. */
function withSaved(count: number, active: string | null): DashboardState {
  let state = start;
  for (let i = 0; i < count; i += 1) state = addDashboard(state, `D${i}`, mine);
  return { ...state, active };
}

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
    expect(loadHomeBoard('Migrated', copyName).layout).toEqual(BUILT_IN_DASHBOARD_LAYOUTS.photo);
  });

  it('starts a new install on Tonight', () => {
    expect(loadHomeBoard('Migrated', copyName)).toEqual({ layout: BUILT_IN_DASHBOARD_LAYOUTS.tonight, dashboards: start });
  });
});

describe('Done', () => {
  const tonight = BUILT_IN_DASHBOARD_LAYOUTS.tonight;

  it('Done closes when nothing changed', () => {
    expect(doneAction(addDashboard(start, 'A', mine), mine, mine)).toBe('close');
    expect(doneAction(start, tonight, tonight)).toBe('close');
    // A built-in left changed by an older version, with no room for a copy: this session did not change it.
    expect(doneAction(withSaved(HOME_DASHBOARDS_MAX, 'tonight'), mine, mine)).toBe('close');
  });

  it('Done closes on a built-in put back the way it ships', () => {
    expect(doneAction(start, tonight, mine)).toBe('close');
  });

  it('Done saves a changed dashboard of your own', () => {
    expect(doneAction(addDashboard(start, 'A', mine), other, mine)).toBe('save');
    const full = withSaved(HOME_DASHBOARDS_MAX, null);
    expect(doneAction({ ...full, active: full.saved[3].id }, other, mine)).toBe('save');
  });

  it('Done on a changed built-in asks for a name, or says it is full', () => {
    expect(doneAction(withSaved(HOME_DASHBOARDS_MAX - 1, 'tonight'), mine, tonight)).toBe('name');
    expect(doneAction(withSaved(HOME_DASHBOARDS_MAX, 'tonight'), mine, tonight)).toBe('full');
  });

  it('Done on a board from no dashboard', () => {
    expect(doneAction({ active: null, saved: [] }, mine, mine)).toBe('close');
    expect(doneAction({ active: null, saved: [] }, other, mine)).toBe('name');
    expect(doneAction(withSaved(HOME_DASHBOARDS_MAX, null), other, mine)).toBe('full');
  });
});

describe('changes left unsaved', () => {
  const active = (state: DashboardState) => state.saved.find(d => d.id === state.active);

  it('settles a changed dashboard of your own into itself', () => {
    const before = addDashboard(start, 'A', mine);
    const after = settleDashboards(before, other, copyName);
    expect(after.active).toBe(before.active);
    expect(after.saved).toHaveLength(1);
    expect(active(after)?.layout).toEqual(other);
  });

  it('settles a changed built-in as a copy', () => {
    const one = settleDashboards(start, mine, copyName);
    expect(active(one)).toMatchObject({ name: 'Tonight copy', layout: mine });
    const two = settleDashboards({ ...one, active: 'tonight' }, other, copyName);
    expect(two.saved.map(d => d.name)).toEqual(['Tonight copy', 'Tonight copy 2']);
    expect(active(two)?.layout).toEqual(other);
  });

  it('settles a changed built-in with ten saved by leaving it', () => {
    const full = withSaved(HOME_DASHBOARDS_MAX, 'tonight');
    expect(settleDashboards(full, other, copyName)).toBe(full);
  });

  it('settles a board from no dashboard', () => {
    const none: DashboardState = { active: null, saved: [] };
    expect(settleDashboards(none, BUILT_IN_DASHBOARD_LAYOUTS.photo, copyName)).toEqual({ active: 'photo', saved: [] });
    expect(active(settleDashboards(none, mine, copyName))).toMatchObject({ name: 'My dashboard', layout: mine });
    const full = withSaved(HOME_DASHBOARDS_MAX, null);
    expect(settleDashboards(full, other, copyName)).toBe(full);
  });

  it('leaves an unchanged board alone', () => {
    const own = addDashboard(start, 'A', mine);
    expect(settleDashboards(own, mine, copyName)).toBe(own);
    expect(settleDashboards(start, BUILT_IN_DASHBOARD_LAYOUTS.tonight, copyName)).toBe(start);
  });

  describe('at page load', () => {
    beforeEach(() => localStorage.clear());
    const store = (state: DashboardState, board: string) => {
      localStorage.setItem(HOME_DASHBOARDS_KEY, serializeDashboards(state));
      localStorage.setItem(HOME_LAYOUT_KEY, board);
    };

    it('saves the board into the dashboard it came from', () => {
      store(addDashboard(start, 'A', mine), JSON.stringify(other));
      const { layout, dashboards } = loadHomeBoard('Migrated', copyName);
      expect(layout).toEqual(other);
      expect(active(dashboards)).toMatchObject({ name: 'A', layout: other });
    });

    it('never saves a stand-in for an unreadable board over a dashboard', () => {
      store(addDashboard(start, 'A', mine), '{broken');
      const { layout, dashboards } = loadHomeBoard('Migrated', copyName);
      expect(layout).toEqual(mine);
      expect(active(dashboards)?.layout).toEqual(mine);
    });

    // A built-in stores no board, so another browser still holds the last one it showed when the account says Tonight is open.
    it('opens the built-in, without a copy, when the board is just another dashboard left behind', () => {
      const own = addDashboard(start, 'A', mine);
      store({ ...own, active: 'tonight' }, JSON.stringify(mine));
      expect(loadHomeBoard('Migrated', copyName)).toEqual({ layout: BUILT_IN_DASHBOARD_LAYOUTS.tonight, dashboards: { ...own, active: 'tonight' } });
    });
  });
});

describe('duplicating', () => {
  it('duplicates a dashboard', () => {
    const one = addDashboard(start, 'A', mine);
    const id = one.saved[0].id;
    const two = duplicateDashboard({ ...one, active: 'tonight' }, id, 'A copy');
    expect(two.saved.map(d => d.name)).toEqual(['A', 'A copy']);
    expect(two.active).toBe(two.saved[1].id);
    expect(two.saved[1].layout).toEqual(mine);
    expect(two.saved[0]).toEqual(one.saved[0]);
    expect(duplicateDashboard(one, 'gone', 'x')).toBe(one);
    const full = withSaved(HOME_DASHBOARDS_MAX, 'tonight');
    expect(duplicateDashboard(full, full.saved[0].id, 'x')).toBe(full);
  });
});
