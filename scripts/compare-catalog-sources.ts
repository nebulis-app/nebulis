/**
 * Lists every difference between dso-catalog.json and the published catalogs, as CSV.
 *   npx tsx scripts/compare-catalog-sources.ts [check] > differences.csv
 */
import fs from 'node:fs';
import { DSO_RECORDS } from '../server/data/dsoCatalogData.js';
import { compareCatalog, type CatalogReferences } from './lib/catalogChecks.js';

const refs = JSON.parse(fs.readFileSync(new URL('../tests/fixtures/catalog-references.json', import.meta.url), 'utf8')) as CatalogReferences;
const only = process.argv[2];
const cell = (v: unknown) => `"${String(v ?? '').replaceAll('"', '""')}"`;
const found = compareCatalog(DSO_RECORDS, refs).filter(d => !only || d.check === only);
console.log(['check,id,have,want', ...found.map(d => [d.check, d.id, d.have, d.want].map(cell).join(','))].join('\n'));
const counts = new Map<string, number>();
for (const d of found) counts.set(d.check, (counts.get(d.check) ?? 0) + 1);
console.error([...counts].map(([check, n]) => `${check}: ${n}`).join('\n'));
