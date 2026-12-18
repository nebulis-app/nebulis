/**
 * Answers the sky view's search box from our catalog.
 *
 * Stellarium's search is not in the engine: it asks `api.stellarium.com`, which our copy cannot reach (CSP, and nothing
 * is sent to Stellarium). `scripts/stellarium-overlay.js` points the engine here instead. The row shape is the one
 * Stellarium's server uses. Deep-sky objects from the catalog, plus the Moon and the planets. Not stars, and not the Sun.
 */
import { designationsFor, search, type DsoEntry } from './dsoCatalog.js';
import { findSolarBodies, solarBodyName, solarBodyPosition, type SolarBodyId, type SolarSite } from './solarSystem.js';

/** Stellarium's own object type codes, which its list turns into a label and an icon. */
const OTYPES: Record<string, string> = {
  G: 'G', GPair: 'PaG', GTrpl: 'GrG', GGroup: 'GrG', OCl: 'OpC', GCl: 'GlC', 'Cl+N': 'Cl*', '*Ass': 'As*',
  PN: 'PN', HII: 'HII', EmN: 'HII', RfN: 'RNe', DrkN: 'DNe', SNR: 'SNR', Neb: 'ISM', QSO: 'QSO', '*': '*', '**': '**',
};

export interface SkySource {
  match: string;
  model: 'dso' | 'planet';
  model_data: { ra: number; de: number; Vmag?: number };
  names: string[];
  types: string[];
  otype: string;
  /** Read back by the overlay, which centers the view there: the engine cannot build an object from a row. */
  resolve_uri: string;
}

const fold = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** "M104" to "M 104", "NGC4594" to "NGC 4594": the spacing Stellarium shows. */
const spaced = (d: string) => d.replace(/^(M|NGC|IC|C|B|MEL|LDN|LBN|UGC)[\s-]*(?=\d)/i, '$1 ');

function namesFor(entry: DsoEntry): string[] {
  const common = [entry.name, ...entry.commonNames].filter(n => fold(n) !== fold(entry.id)).map(n => `NAME ${n}`);
  const numbers = [entry.id, ...designationsFor(entry)].map(spaced);
  const seen = new Set<string>();
  return [...common, ...numbers].filter(n => !seen.has(fold(n)) && seen.add(fold(n)));
}

function toSkySource(entry: DsoEntry, query: string): SkySource {
  const names = namesFor(entry);
  const wanted = fold(query);
  const bare = (n: string) => fold(n.replace(/^NAME /, ''));
  const match = names.find(n => bare(n) === wanted) ?? names.find(n => bare(n).includes(wanted)) ?? names[0] ?? entry.id;
  const ra = Number((entry.ra * 15).toFixed(5));
  const de = Number(entry.dec.toFixed(5));
  const otype = OTYPES[entry.typeCode] ?? '?';
  return {
    match,
    model: 'dso',
    model_data: { ra, de, ...(entry.magnitude === null ? {} : { Vmag: entry.magnitude }) },
    names,
    types: [otype],
    otype,
    resolve_uri: `nebulis:${ra},${de}`,
  };
}

/** The moment and place the sky view is drawn for: the Moon and planets are only where it shows them for these. */
export interface SkyMoment { time: Date; site: SolarSite | null }

function toSolarSource(id: SolarBodyId, { time, site }: SkyMoment): SkySource {
  const at = solarBodyPosition(id, time, site);
  const ra = Number((at.raJ2000 * 15).toFixed(5));
  const de = Number(at.decJ2000.toFixed(5));
  const name = `NAME ${solarBodyName(id)}`;
  const otype = id === 'moon' ? 'Moo' : 'Pla';
  return { match: name, model: 'planet', model_data: { ra, de }, names: [name], types: [otype], otype, resolve_uri: `nebulis:${ra},${de},${id}` };
}

export function skySources(rawQuery: string, limit: number, moment: SkyMoment = { time: new Date(), site: null }): SkySource[] {
  // The engine appends its own "max_results:N" to what was typed.
  // Cut before matching: the pattern backtracks on long runs of spaces and this route has no login.
  const query = rawQuery.slice(0, 200).replace(/\s*max_results:\d+/g, '').trim().slice(0, 80);
  if (!query) return [];
  // The Sun is left out on purpose: a search should not be able to aim a telescope at it.
  const solar = findSolarBodies(query).filter(id => id !== 'sun').map(id => toSolarSource(id, moment));
  return [...solar, ...search(query, limit).map(entry => toSkySource(entry, query))].slice(0, limit);
}
