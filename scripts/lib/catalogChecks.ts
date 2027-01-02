/**
 * Compares dso-catalog.json with published catalogs (tests/fixtures/catalog-references.json) and each record's text
 * with its own fields. Used by tests/backend/dsoCatalogReferences.test.ts and scripts/compare-catalog-sources.ts.
 */
import type { DsoRecord } from '../../server/data/dsoCatalogData.js';

export interface CatalogReferences {
  rc3: Record<string, number>;
  harris: Record<string, number>;
  vdb: Record<string, [type: string, color: string, radiusArcmin: number]>;
  boundaries: [raLow: number, raHigh: number, decLow: number, constellation: string][];
  /** Records OpenNGC gives only a blue (B) magnitude for. The catalog holds visual values only. */
  blueOnly: string[];
}

export interface Difference {
  id: string;
  check: 'galaxy-magnitude' | 'globular-magnitude' | 'blue-magnitude' | 'estimate-note' | 'constellation' | 'reflection-type' | 'vdb-size' | 'type-code'
    | 'text-constellation' | 'text-magnitude' | 'text-size' | 'text-type' | 'text-members' | 'text-distance-only' | 'same-name';
  have: string | number | null;
  want: string | number | null;
}

/** Precession from J2000 to B1875, the equinox the constellation boundaries are drawn in. Hours and degrees. */
function toB1875(raHours: number, dec: number): [number, number] {
  const t = -1.25;
  const rad = (arcsec: number) => (arcsec / 3600) * (Math.PI / 180);
  const zeta = rad(2306.2181 * t + 0.30188 * t * t + 0.017998 * t ** 3);
  const z = rad(2306.2181 * t + 1.09468 * t * t + 0.018203 * t ** 3);
  const theta = rad(2004.3109 * t - 0.42665 * t * t - 0.041833 * t ** 3);
  const ra = (raHours * Math.PI) / 12 + zeta;
  const de = (dec * Math.PI) / 180;
  const a = Math.cos(de) * Math.sin(ra);
  const b = Math.cos(theta) * Math.cos(de) * Math.cos(ra) - Math.sin(theta) * Math.sin(de);
  const c = Math.sin(theta) * Math.cos(de) * Math.cos(ra) + Math.cos(theta) * Math.sin(de);
  return [((((Math.atan2(a, b) + z) * 12) / Math.PI) + 48) % 24, (Math.asin(c) * 180) / Math.PI];
}

export function constellationAt(raHours: number, dec: number, boundaries: CatalogReferences['boundaries']): string | null {
  const [ra, de] = toB1875(raHours, dec);
  return boundaries.find(([low, high, decLow]) => de >= decLow && ra >= low && ra < high)?.[3] ?? null;
}

const CODE_WORD: Record<string, string> = {
  G: 'galaxy', GPair: 'galaxy', GTrpl: 'galaxy', GGroup: 'galaxy', OCl: 'open cluster', GCl: 'globular', PN: 'planetary',
  RfN: 'reflection', HII: 'emission', EmN: 'emission', SNR: 'supernova', DrkN: 'dark',
};
const TEXT_TYPES: [phrase: string, word: string][] = [
  ['planetary nebula', 'planetary'], ['supernova remnant', 'supernova'], ['globular cluster', 'globular'], ['open cluster', 'cluster'],
  ['reflection nebula', 'reflection'], ['emission nebula', 'emission'], ['dark nebula', 'dark'], ['galaxy', 'galax'],
];
const UNIT: Record<string, number> = { arcsecond: 1 / 60, arcminute: 1, degree: 60 };
const NOT_ITS_SIZE_AFTER = /^\s*(from|away|north|south|east|west|apart|to the|of (M|NGC))/;
const NOT_ITS_SIZE_BEFORE = /(declination|within|separat|just|would span|less than|is a)\W+(\w+\W+){0,3}$/;

export function compareCatalog(records: readonly DsoRecord[], refs: CatalogReferences): Difference[] {
  const out: Difference[] = [];
  const names = [...new Set(refs.boundaries.map(b => b[3]))].sort((a, b) => b.length - a.length);
  const inConstellation = new RegExp(`\\b(?:in|of) (?:the (?:\\w+ ){0,3}constellation (?:of )?)?(${names.join('|')}|Camelopardis)\\b`);
  const byName = new Map<string, string>();
  const blue = new Set(refs.blueOnly);

  for (const r of records) {
    const add = (check: Difference['check'], have: Difference['have'], want: Difference['want']) => out.push({ id: r.id, check, have, want });
    const type = r.type.toLowerCase();
    const text = r.description ?? '';

    const v = refs.rc3[r.id];
    if (v !== undefined && (r.magnitude === null || Math.abs(r.magnitude - v) >= 0.4)) add('galaxy-magnitude', r.magnitude, v);
    const gc = refs.harris[r.id];
    if (gc !== undefined && (r.magnitude === null || Math.abs(r.magnitude - gc) >= 0.15)) add('globular-magnitude', r.magnitude, gc);
    // Where OpenNGC has only a B value, what the record holds must be an estimate or a value with its own source.
    const source = r.sources.magnitude ?? '';
    if (r.magnitude !== null && blue.has(r.id) && !r.magnitudeEstimated && (source === '' || source.includes('OpenNGC'))) add('blue-magnitude', r.magnitude, null);
    if (r.magnitudeEstimated && (r.magnitude === null || !source.startsWith('Estimated V:'))) add('estimate-note', source || null, 'Estimated V: ...');

    const real = constellationAt(r.ra, r.dec, refs.boundaries);
    // The two halves of Serpens are one constellation.
    if ((r.constellation ?? '').replace(/ (Caput|Cauda)$/, '') !== real) add('constellation', r.constellation, real);

    for (const d of r.designations) {
      const vdb = /^VDB(\d+)$/.exec(d);
      const entry = vdb && refs.vdb[vdb[1]];
      if (!entry) continue;
      if (!type.includes('reflection')) add('reflection-type', r.type, `${d} is a reflection nebula`);
      if (r.id === d && entry[2] > 0 && Math.abs((r.sizeArcmin ?? 0) / (2 * entry[2]) - 1) > 0.05) add('vdb-size', r.sizeArcmin, 2 * entry[2]);
    }
    const word = CODE_WORD[r.typeCode ?? ''];
    if (word && !type.includes(word)) add('type-code', r.typeCode, r.type);

    if (text) {
      const place = inConstellation.exec(text);
      if (place && real && place[1] !== real && !text.includes(real)) add('text-constellation', place[1], real);

      for (const m of text.matchAll(/\bmagnitude (?:of )?(?:about |around )?(\d+(?:\.\d+)?)/g)) {
        const around = text.slice(Math.max(0, m.index - 60), m.index + m[0].length + 20);
        if (r.id.startsWith('VDB') || /star|supernova|quasar|visual magnitude/.test(around)) continue;
        if (r.magnitude === null || Math.abs(Number(m[1]) - r.magnitude) > 0.6) add('text-magnitude', Number(m[1]), r.magnitude);
      }
      for (const m of text.matchAll(/(\d+(?:\.\d+)?)(?: (?:by|x|×|to) (\d+(?:\.\d+)?))?[\s-](arcsecond|arcminute|degree)s?\b/g)) {
        const size = Math.max(Number(m[1]), Number(m[2] ?? 0)) * UNIT[m[3]];
        if (NOT_ITS_SIZE_AFTER.test(text.slice(m.index + m[0].length)) || NOT_ITS_SIZE_BEFORE.test(text.slice(0, m.index))) continue;
        if (r.sizeArcmin === null || size / r.sizeArcmin > 1.8 || size / r.sizeArcmin < 0.55) add('text-size', Math.round(size * 100) / 100, r.sizeArcmin);
      }
      const first = text.split('. ')[0].toLowerCase();
      if (/\b(is|are) (an?|the|one of|two|another|among)\b/.test(first)) {
        const said = TEXT_TYPES.filter(([phrase]) => first.includes(phrase));
        if (said.length > 0 && !said.some(([, w]) => type.includes(w))) add('text-type', said[0][0], r.type);
      }
      const members = r.designations.some(d => d.startsWith('ARP')) ? /interacting galaxies \(([^)]*)\)|galaxy \(([^)]*)\)/.exec(text) : null;
      const list = (members?.[1] ?? members?.[2] ?? '').split(', ').filter(Boolean);
      if (new Set(list).size < list.length || list.some(n => /^ARP\b/.test(n))) add('text-members', list.join(', '), null);
      if (r.distanceLy === null && /light[- ]years? (away|from (earth|us|the sun))|mly away|megalight|at (a )?distance of/i.test(text)) add('text-distance-only', 'text gives a distance', null);
    }

    for (const name of new Set([r.name, ...r.names].map(n => n.toLowerCase()))) {
      const other = byName.get(name);
      if (other) add('same-name', name, other);
      else byName.set(name, r.id);
    }
  }
  return out;
}
