import { describe, expect, it } from 'vitest';
import { catalogItems, goToSections, matchItems, matchLibrary, matchNights, type GoToItem } from '../../src/lib/goTo';
import type { AstroObject } from '../../src/types';
import type { ObservationSummary } from '../../src/lib/api/observations';
import type { ExploreRow } from '../../src/lib/api/explore';

const object = (id: string, name: string, extra: Partial<AstroObject> = {}) =>
  ({ id, catalogId: id, name, type: 'Galaxy', constellation: '', ...extra }) as AstroObject;
const night = (objectId: string, objectName: string, date: string) =>
  ({ objectId, objectName, catalogId: objectId, date }) as ObservationSummary;
const page = (title: string): GoToItem => ({ id: `page:${title}`, kind: 'page', title, to: '/' });
const action = (title: string): GoToItem => ({ id: `action:${title}`, kind: 'action', title });

const LIBRARY = [
  object('M81', "Bode's Galaxy"), object('M8', 'Lagoon Nebula', { type: 'Nebula' }), object('M42', 'Orion Nebula', { type: 'Nebula', constellation: 'Orion' }),
  object('NGC7000', 'North America Nebula', { aliases: ['C20'] }),
];

describe('objects', () => {
  it('puts an exact catalog number before ones that only start with it', () => {
    const found = matchLibrary(LIBRARY, 'm 8');
    expect(found.items.map(i => i.id)).toEqual(['object:M8', 'object:M81']);
    expect(found.exact).toBe(true);
  });

  it('finds another catalog name and links to the object', () => {
    expect(matchLibrary(LIBRARY, 'caldwell 20').items[0].to).toBe('/object/NGC7000');
  });

  it('waits for a second letter', () => {
    expect(matchLibrary(LIBRARY, 'm').items).toEqual([]);
  });
});

describe('nights', () => {
  const NIGHTS = [night('M42', 'Orion Nebula', '2026-11-03'), night('M42', 'Orion Nebula', '2026-11-23'), night('M31', 'Andromeda Galaxy', '2026-11-03'), night('M31', 'Andromeda Galaxy', '2026-10-03')];
  const found = (q: string) => matchNights(NIGHTS, q).map(i => i.id);

  it.each(['nov 3', '3 november', 'November 3, 2026', '2026-11-03'])('reads the date in "%s"', query => {
    expect(found(query)).toEqual(['night:M31:2026-11-03', 'night:M42:2026-11-03']);
  });

  it('narrows a month by object, newest first', () => {
    expect(found('orion nov')).toEqual(['night:M42:2026-11-23', 'night:M42:2026-11-03']);
  });

  it('is not triggered by an object name or a bare number', () => {
    expect(found('orion')).toEqual([]);
    expect(found('31')).toEqual([]);
    expect(found('m31')).toEqual([]);
  });
});

describe('order', () => {
  const build = (query: string, extra: Partial<Parameters<typeof goToSections>[0]> = {}) => goToSections({
    query, objects: matchLibrary(LIBRARY, query), nights: [], pages: [page('Planner'), page('Library'), page('Settings')], actions: [action('Theme: Night')],
    settings: [{ id: 's', kind: 'setting', title: 'Night theme' }], catalog: [], ...extra,
  }).map(s => s.kind);

  it('lists pages and actions before anything is typed', () => {
    expect(build('')).toEqual(['page', 'action']);
  });

  it('puts a page first when its name is being typed, so Enter opens it', () => {
    expect(build('plan', { catalog: [{ id: 'c', kind: 'catalog', title: 'Blue Planetary' }] })).toEqual(['page', 'catalog']);
  });

  it('puts an object first when it is named exactly', () => {
    expect(build('m42')[0]).toBe('object');
  });

  it('finds actions and settings by any word', () => {
    expect(build('night')).toEqual(['action', 'setting']);
  });

  it('keeps the catalog, which answers late, at the end', () => {
    expect(build('nebula', { catalog: [{ id: 'c', kind: 'catalog', title: 'Horsehead Nebula' }] }).at(-1)).toBe('catalog');
  });
});

it('ignores accents and puts a title that starts with the words first', () => {
  const items = [{ title: 'Site: Élévation' }, { title: 'Élévation' }];
  expect(matchItems(items, 'elevation').map(i => i.title)).toEqual(['Élévation', 'Site: Élévation']);
});

it('leaves a catalog object out when the library list already shows it', () => {
  const library = [...LIBRARY, object('M31', 'Andromeda Galaxy', { variants: [{ objectId: 'M31_mosaic', label: 'Mosaic' }] })];
  const row = (id: string, libraryObjectId: string | null) => ({ id, name: id, type: 'Nebula', constellation: null, libraryObjectId }) as unknown as ExploreRow;
  const items = catalogItems([row('M42', 'M42'), row('M31', 'M31_mosaic'), row('NGC2024', null)], library, matchLibrary(library, 'm42').items);
  expect(items.map(i => i.to)).toEqual(['/object/M31', '/explore/all?q=NGC2024']);
});
