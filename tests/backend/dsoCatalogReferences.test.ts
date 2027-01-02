import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DSO_RECORDS, recordFor, type DsoRecord } from '../../server/data/dsoCatalogData';
import { bandForObjectType } from '../../server/lib/filterBands';
import { resolveCanonicalId } from '../../server/lib/catalogAliases';
import { getById } from '../../server/lib/dsoCatalog';
import { compareCatalog, constellationAt, type CatalogReferences, type Difference } from '../../scripts/lib/catalogChecks';

// The catalog against the published ones, and every record's text against its own fields.
// `npx tsx scripts/compare-catalog-sources.ts` prints the same differences as CSV.
const read = <T>(name: string) => JSON.parse(fs.readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8')) as T;
const refs = read<CatalogReferences>('catalog-references');
const open = read<Record<string, Record<string, string>>>('catalog-open-questions');
const found = compareCatalog(DSO_RECORDS, refs);

const CHECKS: [Difference['check'], string][] = [
  ['galaxy-magnitude', 'has the visual magnitude of the whole galaxy (RC3)'],
  ['globular-magnitude', 'has the visual magnitude of the whole globular cluster (Harris)'],
  ['blue-magnitude', 'holds no blue magnitude: estimated, or measured with its own source'],
  ['estimate-note', 'says how every estimated magnitude was worked out'],
  ['constellation', 'names the constellation its coordinates lie in'],
  ['reflection-type', 'calls the van den Bergh nebulas reflection nebulas'],
  ['vdb-size', 'gives the van den Bergh nebulas their published diameter'],
  ['type-code', 'keeps the type and its code together'],
  ['text-constellation', 'names the same constellation in the text'],
  ['text-magnitude', 'gives the same magnitude in the text'],
  ['text-size', 'gives the same size in the text'],
  ['text-type', 'gives the same type in the text'],
  ['text-members', 'names each member of an Arp group once'],
  ['text-distance-only', 'stores the distance its text gives'],
  ['same-name', 'gives a common name to one object'],
];

describe('the catalog against published sources', () => {
  it.each(CHECKS)('%s: %s', check => {
    const now = found.filter(d => d.check === check);
    const known = Object.keys(open[check] ?? {});
    expect(now.filter(d => !known.includes(d.id))).toEqual([]);
    expect(known.filter(id => !now.some(d => d.id === id)), 'settled: take these off catalog-open-questions.json').toEqual([]);
  });

  it('finds a wrong value, so the checks above are not passing by accident', () => {
    const wrong = (id: string, change: Partial<DsoRecord>) => compareCatalog([{ ...recordFor(id)!, ...change }], refs).map(d => d.check);
    expect(wrong('M22', { magnitude: 6.17 })).toContain('globular-magnitude');
    expect(wrong('M104', { magnitude: 8.59 })).toContain('galaxy-magnitude');
    // A galaxy OpenNGC has only a blue figure for: put the B value back, or drop the note.
    const estimated = DSO_RECORDS.find(r => r.magnitudeEstimated)!;
    expect(wrong(estimated.id, { magnitudeEstimated: false, sources: {} })).toContain('blue-magnitude');
    expect(wrong(estimated.id, { sources: {} })).toContain('estimate-note');
    expect(wrong('M42', { constellation: 'Unknown' })).toContain('constellation');
    expect(wrong('IC448', { type: 'Emission Nebula' })).toEqual(expect.arrayContaining(['reflection-type', 'type-code']));
    expect(wrong('VDB1', { sizeArcmin: 17.2 })).toEqual(expect.arrayContaining(['vdb-size', 'text-size']));
    expect(wrong('NGC3115', { description: 'The Spindle Galaxy in Leo is a lenticular galaxy.' })).toContain('text-constellation');
    expect(wrong('SH2-188', { type: 'Emission Nebula' })).toContain('text-type');
    expect(wrong('NGC7293', { description: 'The largest at nearly 3 degrees across.' })).toContain('text-size');
    expect(wrong('ARP17', { description: 'Arp 17 is a pair of interacting galaxies (UGC 3972, UGC 3972) in Camelopardalis.' })).toContain('text-members');
  });

  it('places stars in the right constellation, the edges of the sky included', () => {
    expect(constellationAt(2.53, 89.26, refs.boundaries)).toBe('Ursa Minor');
    expect(constellationAt(5.588, -5.39, refs.boundaries)).toBe('Orion');
    expect(constellationAt(21.146, -88.956, refs.boundaries)).toBe('Octans');
    expect(constellationAt(0.0, 0.0, refs.boundaries)).toBe('Pisces');
  });
});

describe('corrections of the December 2026 catalog review', () => {
  // The nebula people photograph, not the small cluster inside it. Source of each: the record's own `sources.size`.
  it.each([['IC1396', 170], ['IC1848', 150], ['IC1805', 150], ['NGC2264', 40], ['IC2944', 75], ['NGC6334', 35], ['NGC2070', 40], ['NGC7293', 25], ['IC349', 0.5], ['C99', 420]])(
    '%s has the size of the whole object', (id, size) => {
      expect(recordFor(id)!.sizeArcmin).toBe(size);
      expect(recordFor(id)!.sources.size).toBeTruthy();
    });

  it('does not give the Soul Nebula the magnitude of its cluster', () => expect(recordFor('IC1848')!.magnitude).toBeNull());

  it.each([['NGC2238', 'NGC2237'], ['IC4703', 'M16'], ['VDB22', 'NGC1435']])('%s is part of %s, not an object of its own', (part, whole) => {
    expect(resolveCanonicalId(part)).toBe(whole);
  });

  it.each([['SH2-188', 'narrowband'], ['SH2-290', 'narrowband'], ['SH2-103', 'narrowband'], ['SH2-191', 'broadband'], ['SH2-197', 'broadband'], ['SH2-136', 'broadband'],
    ['IC4604', 'broadband'], ['IC448', 'broadband'], ['NGC1973', 'broadband'], ['NGC1977', 'broadband'], ['IC434', 'narrowband']])('advises the right filter for %s', (id, band) => {
    expect(bandForObjectType(getById(id)!.type)).toBe(band);
  });

  it.each([['NGC5897', 41400], ['NGC6293', 28700], ['NGC1245', 10440], ['NGC2129', 6706]])('%s has a distance, not the diameter or age from its text', (id, distance) => {
    expect(recordFor(id)!.distanceLy).toBe(distance);
  });

  it('puts no object outside the Milky Way\'s neighborhood closer than the nearest star cluster', () => {
    expect(DSO_RECORDS.filter(r => r.distanceLy !== null && r.distanceLy < 100).map(r => r.id)).toEqual([]);
  });
});
