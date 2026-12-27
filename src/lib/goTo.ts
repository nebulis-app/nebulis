/**
 * The matching and ordering behind the app's one search box (components/goTo/GoToPalette). Free of React and of the network,
 * so it can be tested. The groups follow the Mac app's Go To box, plus settings and actions.
 */
import type { ObservationSummary } from './api/observations';
import type { ExploreRow } from './api/explore';
import type { AstroObject } from '../types';
import { isExactMatch, matchesObject } from './dsoSearch';
import { formatDate } from './formatLocale';

export type GoToKind = 'object' | 'night' | 'page' | 'setting' | 'action' | 'catalog';

export interface GoToItem {
  id: string;
  kind: GoToKind;
  title: string;
  subtitle?: string;
  /** Where it leads. An action has `run` instead. */
  to?: string;
  run?: () => void;
  /** Other words it can be found by. */
  keywords?: string;
}

export interface GoToSection {
  kind: GoToKind;
  items: GoToItem[];
}

export const GO_TO_LIMITS: Record<GoToKind, number> = { object: 6, night: 6, page: 20, setting: 5, action: 12, catalog: 6 };

/** Lowercase without accents, so "elevation" finds "Élévation". */
export function foldText(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Items whose words hold everything typed; a title that starts with it comes first. */
export function matchItems<T extends { title: string; subtitle?: string; keywords?: string }>(items: T[], query: string): T[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const rank = (item: T) => {
    const title = foldText(item.title);
    return title.startsWith(words[0]) ? 0 : title.includes(words[0]) ? 1 : 2;
  };
  return items
    .filter(item => {
      const text = foldText(`${item.title} ${item.subtitle ?? ''} ${item.keywords ?? ''}`);
      return words.every(w => text.includes(w));
    })
    .map(item => ({ item, rank: rank(item) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => item);
}

const joinDetail = (title: string, parts: (string | null | undefined)[]) =>
  parts.filter(p => p && foldText(p) !== foldText(title)).join(' · ');

const isExactObject = (o: AstroObject, query: string) =>
  isExactMatch({ id: o.catalogId || o.id, ngcName: o.catalogId || o.id, name: o.name, constellation: null, commonNames: o.nicknames ?? [], aliases: o.aliases ?? [] }, query);

export function matchLibrary(objects: AstroObject[], query: string): { items: GoToItem[]; exact: boolean } {
  if (query.trim().length < 2) return { items: [], exact: false };
  const hits = objects.filter(o => matchesObject(o, query));
  const exact = hits.filter(o => isExactObject(o, query));
  const exactIds = new Set(exact.map(o => o.id));
  const typed = foldText(query.trim());
  const rest = hits
    .filter(o => !exactIds.has(o.id))
    .sort((a, b) => Number(foldText(b.name).startsWith(typed)) - Number(foldText(a.name).startsWith(typed)) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return {
    exact: exact.length > 0,
    items: [...exact, ...rest].map(o => ({
      id: `object:${o.id}`,
      kind: 'object',
      title: o.name,
      subtitle: joinDetail(o.name, [o.catalogId, o.type, o.constellation]),
      to: `/object/${encodeURIComponent(o.id)}`,
    })),
  };
}

/** The words a night can be typed as: "2026-11-03", "2026", "3", "nov", "november", and the month in the app's language. */
function dateWords(date: string): string[] {
  const at = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(at.getTime())) return [date];
  const month = (locale: string | null, style: 'long' | 'short') => (locale
    ? new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' }).format(at)
    : formatDate(at, { month: style, timeZone: 'UTC' }));
  return [
    date, String(at.getUTCFullYear()), String(at.getUTCDate()),
    ...[month('en', 'long'), month('en', 'short'), month(null, 'long'), month(null, 'short')].map(foldText),
  ];
}

/**
 * Nights found by date, alone or with an object's name: "nov 3", "3 november 2026", "2026-11", "orion nov". Newest first.
 * `library` names the variant a night belongs to, so a mosaic's night is told apart from the object's own on the same date.
 */
export function matchNights(observations: ObservationSummary[], query: string, library: AstroObject[] = [], limit = GO_TO_LIMITS.night): GoToItem[] {
  const words = foldText(query).replace(/,/g, ' ').split(/\s+/).filter(Boolean);
  if (words.join('').length < 3) return [];
  const variants = new Map(library.flatMap(o => o.variants ?? []).map(v => [v.objectId, v.label]));
  const wordsFor = new Map<string, string[]>();
  const hits = observations.filter(o => {
    let spellings = wordsFor.get(o.date);
    if (!spellings) wordsFor.set(o.date, spellings = dateWords(o.date));
    const name = foldText(`${o.objectName} ${o.catalogId}`);
    // A day has to be typed in full, so "nov 2" is not also the 20th to the 29th. Three letters are enough for a month.
    const isDate = (w: string) => spellings.some(s => (/^\d{1,2}$/.test(w) ? s === String(Number(w)) : w.length >= 3 && s.startsWith(w)));
    return words.some(isDate) && words.every(w => isDate(w) || (w.length >= 2 && name.includes(w)))
      // A bare day number says too little.
      && !(words.length === 1 && /^\d{1,3}$/.test(words[0]));
  });
  return hits
    .sort((a, b) => b.date.localeCompare(a.date) || a.objectName.localeCompare(b.objectName))
    .slice(0, limit)
    .map(o => ({
      id: `night:${o.objectId}:${o.date}`,
      kind: 'night',
      title: formatDate(new Date(`${o.date}T12:00:00Z`), { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }),
      subtitle: joinDetail('', [o.objectName, variants.get(o.objectId)]),
      to: `/observations/${encodeURIComponent(o.objectId)}/${o.date}`,
    }));
}

/** Catalog rows, leaving out what the library list already shows. A row the library holds, itself or as a mosaic, opens that object. */
export function catalogItems(rows: ExploreRow[], library: AstroObject[], shownObjects: GoToItem[]): GoToItem[] {
  const shown = new Set(shownObjects.map(i => i.id));
  return rows.flatMap(row => {
    const held = library.find(o => o.id === row.libraryObjectId || o.catalogId === row.id || o.variants?.some(v => v.objectId === row.libraryObjectId));
    if (held && shown.has(`object:${held.id}`)) return [];
    const heldId = held?.id ?? row.libraryObjectId;
    return [{
      id: `catalog:${row.id}`,
      kind: 'catalog' as const,
      title: row.name,
      subtitle: joinDetail(row.name, [row.id, row.type, row.constellation]),
      to: heldId ? `/object/${encodeURIComponent(heldId)}` : `/explore/all?q=${encodeURIComponent(row.id)}`,
    }];
  });
}

/**
 * The groups in the order they are listed. With nothing typed the box switches pages and runs actions. Once something is typed,
 * what the person shot comes first, unless the words begin a page's or an action's name ("plan", "sett"): those go on top, so
 * Enter opens the Planner and not a planetary nebula. The catalog answers last and later than the rest, and it stays at the end
 * so its arrival never moves the row Enter would open.
 */
export function goToSections(input: {
  query: string;
  objects: { items: GoToItem[]; exact: boolean };
  nights: GoToItem[];
  pages: GoToItem[];
  settings: GoToItem[];
  actions: GoToItem[];
  catalog: GoToItem[];
}): GoToSection[] {
  const { query, objects, nights, catalog } = input;
  const typed = foldText(query.trim());
  const pages = matchItems(input.pages, query);
  const actions = matchItems(input.actions, query);
  const settings = typed ? matchItems(input.settings, query) : [];
  const section = (kind: GoToKind, items: GoToItem[]): GoToSection => ({ kind, items: items.slice(0, GO_TO_LIMITS[kind]) });
  const names = [section('page', pages), section('action', actions)];
  const things = [section('object', objects.items), section('night', nights)];
  const startsName = typed.length >= 2 && !objects.exact && [...pages, ...actions].some(i => foldText(i.title).startsWith(typed));
  const all = !typed ? names
    : startsName ? [...names, ...things, section('setting', settings), section('catalog', catalog)]
      : [...things, ...names, section('setting', settings), section('catalog', catalog)];
  return all.filter(s => s.items.length > 0);
}
