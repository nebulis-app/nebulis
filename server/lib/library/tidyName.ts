import { cometKey } from './movingObject.js';

/**
 * How a folder name reads as a title, for an object the catalog does not know. Two things only, and never a guess:
 *
 *   a comet's designation   "C2025R3PANSTARRS" -> "C/2025 R3 (PANSTARRS)", "161PHartley-IRAS" -> "161P/Hartley-IRAS"
 *   the "_mosaic" ending    "Skymosaic_mosaic" -> "Skymosaic" (the card shows a Mosaic badge instead)
 *
 * Any other name stays exactly as written. A tidied name goes through unchanged. Only what is shown: ids and folders keep
 * their spelling. The Mac, iPhone and Android standalone libraries have the same rule (`CatalogStore.tidyName`); `import-ids.golden.json` pins them.
 */
export function tidyUnknownName(given: string): string {
  const base = given.replace(/_mosaic$/i, '').trim() || given;
  return cometName(base) ?? base;
}

function cometName(name: string): string | null {
  const id = name.replace(/^comet[\s_-]*/i, '').replace(/_(photo|video)$/i, '');
  const key = cometKey(id);
  if (!key) return null;

  const provisional = /^[CPDXI][\s/_-]*[0-9]{4}[\s_-]*[A-HJ-Y][A-Z]?[0-9]+(.*)$/i.exec(id);
  if (provisional) {
    const fragment = /^-([A-Z])$/i.exec(provisional[1]);
    if (fragment) return `${key}-${fragment[1].toUpperCase()}`;
    const who = discoverer(provisional[1]);
    return who === '' ? key : /^[A-Z]/i.test(who) ? `${key} (${who})` : null;
  }

  const periodic = /^[0-9]{1,4}P(.*)$/i.exec(id);
  if (!periodic) return null;
  // "73P-B" is a fragment. "12P Ha" is a filter, so it stays as written.
  if (key.includes('-')) return periodic[1].startsWith('-') ? key : null;
  const who = discoverer(periodic[1]);
  return who === '' ? key : /^[A-Z][A-Za-z'-]{2}/.test(who) ? `${key}/${who}` : null;
}

/** The name after a designation, without the separators, brackets or the word "Comet" around it. */
function discoverer(rest: string): string {
  return rest.replace(/[_()\s]+/g, ' ').replace(/^[\s/:-]+|\s+$/g, '').replace(/^[Cc]omet[\s-]*(?=[A-Z])/, '');
}
