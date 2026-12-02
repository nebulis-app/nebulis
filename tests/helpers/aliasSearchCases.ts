// Shared by the dsoAliasSearch*.test.ts files. They are separate files so Vitest can run them at the same time.
import { getById, getPlannerCatalog, plannerSearchFields } from '../../server/lib/dsoCatalog';
import { normalizeDesignation, resolveCanonicalId } from '../../server/lib/catalogAliases';

/**
 * Every object must be findable by every name it has, in every spelling a
 * person types: catalog number (M31, NGC 224), long form (Messier 31, Caldwell
 * 39, Sharpless 155), Caldwell/Messier/Sharpless/Melotte aliases, and common
 * names (Andromeda Galaxy, Eskimo Nebula). A search that misses any of these
 * is a bug in the search, not in the query.
 *
 * Two searches are checked against the same cases, because the app has two:
 *   - the server catalog search (`search`), behind the Planner's backfill and
 *     the Wishlist, Reclassify, Move observation and New observation pickers;
 *   - the Planner list's in-browser matcher (`matchesSearch`), run on the exact
 *     fields the server sends for each target (`plannerSearchFields`).
 *
 * The objects are chosen to mix every shape: Messier objects with an NGC number
 * and a nickname, Caldwell objects, Sharpless-only objects, NGC/IC objects with
 * no nickname, a Messier object with no NGC number, and objects whose alias is
 * the only thing connecting two catalogs. Add an object here whenever a search
 * for it fails in the wild.
 */
export const TEST_OBJECTS = [
  'M31', 'M42', 'M45', 'M81', 'M82', 'M101', 'M51', 'M13', 'M27', 'M57', 'M16', 'M8', 'M20', 'M33', 'M1', 'M104', 'M40', 'M24',
  'NGC7000', 'NGC2392', 'NGC7293', 'IC342', 'NGC6992', 'NGC7331', 'NGC869', 'NGC2237', 'IC434', 'SH2-155', 'NGC891',
  'C9', 'NGC1499', 'NGC6888', 'NGC3372', 'NGC5128', 'IC1396', 'NGC6543', 'NGC4565', 'SH2-240', 'NGC5866', 'NGC253', 'NGC6960', 'IC405', 'NGC2244',
];

/** The row the Planner's tonight list is built from: the Planner's own entry
 *  where there is one (it keeps OpenNGC's "C9" for the Cave Nebula), else the
 *  search entry. */
export const entryFor = (id: string) => getPlannerCatalog().find((e) => e.id === id) ?? getById(id)!;
export const canonical = (id: string) => resolveCanonicalId(id).toUpperCase().replace(/\s+/g, '');

/** Every spelling of one designation that a person might type. */
function designationSpellings(d: string): string[] {
  const m = d.match(/^([A-Za-z]+?)(?:2-)?(\d+)([A-Za-z]?)$/);
  if (!m) return [d, d.toLowerCase()];
  const prefix = d.toUpperCase().startsWith('SH2') ? 'SH2' : m[1]!.toUpperCase();
  const num = String(Number(m[2])) + m[3];
  const out = new Set<string>([d, d.toLowerCase(), d.toUpperCase(), `  ${d}  `]);
  const add = (...xs: string[]) => xs.forEach((x) => out.add(x));
  switch (prefix) {
    case 'M':
      add(`M${num}`, `m${num}`, `M ${num}`, `Messier ${num}`, `messier ${num}`, `MESSIER ${num}`, `Messier${num}`, `Messier-${num}`);
      break;
    case 'C':
      add(`C${num}`, `c${num}`, `C ${num}`, `Caldwell ${num}`, `caldwell ${num}`, `CALDWELL ${num}`, `Caldwell${num}`);
      break;
    case 'SH2':
      add(`Sh2-${num}`, `SH2-${num}`, `sh2-${num}`, `Sh2 ${num}`, `sh2${num}`, `Sh 2-${num}`, `Sh 2 ${num}`, `Sharpless ${num}`, `sharpless ${num}`, `Sharpless${num}`);
      break;
    case 'NGC':
    case 'IC':
      add(`${prefix}${num}`, `${prefix.toLowerCase()}${num}`, `${prefix} ${num}`, `${prefix}${num.padStart(4, '0')}`, `${prefix} ${num.padStart(4, '0')}`, `${prefix.toLowerCase()} ${num}`);
      break;
    case 'MEL':
      add(`Mel ${num}`, `Mel${num}`, `Mel ${num.padStart(3, '0')}`, `Melotte ${num}`, `melotte ${num}`);
      break;
    default:
      break;
  }
  return [...out];
}

/** Spellings of a common name: as written, case, punctuation, padding. */
function nameSpellings(n: string): string[] {
  const out = new Set<string>([n, n.toLowerCase(), n.toUpperCase(), `  ${n}  `, n.replace(/['’]/g, ''), n.replace(/-/g, ' '), n.replace(/\s+/g, '')]);
  return [...out].filter((x) => x.trim().length > 0);
}

const isDesignation = (s: string) => /^(M|NGC|IC|C|SH2-|MEL|ESO|PGC|UGC|Messier|Caldwell|Sharpless|Melotte|Barnard|B)\s*-?\d/i.test(s.trim());

interface Case { query: string; kind: 'designation' | 'name' | 'partial' }

export function casesFor(id: string): Case[] {
  const e = entryFor(id);
  const f = plannerSearchFields(e);
  const designations = new Set<string>([f.id, f.ngcName, ...f.aliases]);
  if (e.messier != null) designations.add(`M${e.messier}`);
  const names = new Set<string>([f.name, ...f.commonNames]);
  const cases: Case[] = [];
  for (const d of designations) for (const q of designationSpellings(normalizeDesignation(d))) cases.push({ query: q, kind: 'designation' });
  for (const n of names) {
    if (isDesignation(n)) { for (const q of designationSpellings(normalizeDesignation(n))) cases.push({ query: q, kind: 'designation' }); continue; }
    for (const q of nameSpellings(n)) cases.push({ query: q, kind: 'name' });
    // The first word of a multi-word nickname ("Eskimo", "Andromeda").
    const first = n.split(/\s+/)[0]!;
    if (n.split(/\s+/).length > 1 && first.length >= 5) cases.push({ query: first, kind: 'partial' });
  }
  return cases;
}

/** Fails with every offending spelling in the message, so one run shows the lot. */
export function expectNone(failures: string[], id: string): void {
  if (failures.length) throw new Error(`${id}: ${failures.length} spelling(s) not found\n  ${failures.join('\n  ')}`);
}
