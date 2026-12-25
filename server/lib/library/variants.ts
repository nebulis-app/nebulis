/**
 * The folders that hold one object: M42 and M42_mosaic are listed as one target with a "Mosaic" variant.
 */
import { resolveCanonicalId } from '../catalogAliases.js';
import { cometKey } from './movingObject.js';
import { listObjectGroupingRows } from './objects.js';
import { getLocalSessions } from './observations.js';

const VARIANT_LABELS: Record<string, string> = {
  mosaic: 'Mosaic', mosaick: 'Mosaic', mosiac: 'Mosaic',
  ha: 'Hα', oiii: 'OIII', sii: 'SII',
  sho: 'SHO', hoo: 'HOO',
  rgb: 'RGB', lrgb: 'LRGB',
  lum: 'Luminance', luminance: 'Luminance',
  nb: 'Narrowband', narrowband: 'Narrowband', broadband: 'Broadband',
  bicolor: 'Bicolor', tricolor: 'Tricolor', hargb: 'HaRGB',
  photo: 'Photo', video: 'Video',
};

// Keep this suffix list in sync with normalizeCatalogId (telescopeFiles.ts):
// any suffix the normalizer strips for grouping must be recognized here so the
// folded variant gets a clean label instead of falling back to its raw id.
export function extractVariantLabel(objectId: string): string | null {
  const m = objectId.match(/[_\s]+(mosai[ck]|mosiac|panel\d*|ha|oiii|sii|sho|hoo|rgb|lrgb|nb|narrowband|broadband|luminance|lum|bicolor|tricolor|hargb|photo|video)\s*\d*$/i);
  if (!m) return null;
  const key = m[1].toLowerCase().replace(/\d+$/, '');
  return VARIANT_LABELS[key] ?? (m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase());
}

/** Same key groupByVariants folds objects under, from the two columns that decide it. */
export function variantGroupKey(id: string, catalogId: string): string {
  return cometKey(catalogId) ?? cometKey(id) ?? resolveCanonicalId(catalogId);
}

/** What the same night holds in the object's other folders: the object page adds these to the night, the night's own
 *  page shows them beside its figures. */
export function nightInVariants(objectId: string, date: string) {
  const rows = listObjectGroupingRows();
  const self = rows.find(r => r.id === objectId);
  if (!self) return [];
  const key = variantGroupKey(self.id, self.catalogId);
  return rows.filter(r => r.id !== objectId && variantGroupKey(r.id, r.catalogId) === key).flatMap(r => {
    const s = getLocalSessions(r.id).find(x => x.date === date && x.hasPicture);
    return s && (s.integrationSec || s.framesStacked)
      ? [{ objectId: r.id, label: extractVariantLabel(r.id) ?? r.id, integrationSec: s.integrationSec, framesStacked: s.framesStacked }]
      : [];
  });
}
