import type { TFunction } from 'i18next';
import type { AlbumRules } from '../../lib/api/shares';

export const RULE_TYPES = ['any', 'galaxies', 'nebulae', 'clusters', 'other'] as const;
export const RULE_CATALOGS = ['any', 'messier', 'caldwell', 'ngc', 'ic', 'sharpless'] as const;

export const NO_RULES: AlbumRules = { type: 'any', year: null, catalog: 'any', favorites: false, processed: false, bestPerObject: false };

/** What a smart album holds, in one line: "Nebulae · 2026 · Best one per object". */
export function describeRules(rules: AlbumRules, t: TFunction<'library'>): string {
  const parts = [
    rules.type !== 'any' && t(`sharing.smart.types.${rules.type}`),
    rules.year !== null && String(rules.year),
    rules.catalog !== 'any' && t(`sharing.smart.catalogs.${rules.catalog}`),
    rules.favorites && t('sharing.smart.favoritesShort'),
    rules.processed && t('sharing.smart.processedShort'),
    rules.bestPerObject && t('sharing.smart.best'),
  ].filter((part): part is string => !!part);
  return parts.length ? parts.join(' · ') : t('sharing.smart.everything');
}
