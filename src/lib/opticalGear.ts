/**
 * Linking an optical configuration's gear to what its frames say: a filter name the frames carry ("H", "OIII") to a
 * filter in the gear list, and the camera name in the FITS (INSTRUME) to the configuration. These are suggestions the
 * owner confirms in Settings → Telescopes; nothing is linked without them.
 */
import { gearLabel, type GearItem } from './api/gear';
import type { OpticalConfigFilter, SeenGear, TelescopeOpticalConfig } from './api/telescopes';

/** The gear part of an optical configuration, as the settings form edits it. */
export interface OpticalGearState {
  scopeGearId: string | null;
  reducerGearId: string | null;
  cameraGearId: string | null;
  cameraMatch: string | null;
  filters: OpticalConfigFilter[];
}

export const NO_OPTICAL_GEAR: OpticalGearState = { scopeGearId: null, reducerGearId: null, cameraGearId: null, cameraMatch: null, filters: [] };

type Band = 'ha' | 'oiii' | 'sii' | 'hb' | 'l' | 'r' | 'g' | 'b';

/** A frame's filter name, as a band: short names are what capture software writes. */
const FRAME_NAMES: Record<string, Band> = {
  h: 'ha', ha: 'ha', halpha: 'ha', hα: 'ha',
  o: 'oiii', o3: 'oiii', oiii: 'oiii',
  s: 'sii', s2: 'sii', sii: 'sii',
  hb: 'hb', hbeta: 'hb', hβ: 'hb',
  l: 'l', lum: 'l', luminance: 'l',
  r: 'r', red: 'r', g: 'g', green: 'g', b: 'b', blue: 'b',
};

/** What a filter's own name says it passes. Single letters are left out here: "L-Pro" is not a luminance filter. */
const GEAR_WORDS: Record<string, Band> = {
  ha: 'ha', halpha: 'ha', hα: 'ha', hydrogen: 'ha',
  o3: 'oiii', oiii: 'oiii', oxygen: 'oiii',
  s2: 'sii', sii: 'sii', sulfur: 'sii', sulphur: 'sii',
  hb: 'hb', hbeta: 'hb', hβ: 'hb',
  lum: 'l', luminance: 'l', red: 'r', green: 'g', blue: 'b',
};

const squash = (s: string) => s.toLowerCase().replace(/[\s_\-.]+/g, '');

export function frameBand(name: string): Band | null {
  return FRAME_NAMES[squash(name)] ?? null;
}

/** The bands a filter's name names: "Antlia 3nm Ha Pro" → ha; "Baader H-alpha 7nm" → ha. */
export function gearBands(item: Pick<GearItem, 'name' | 'model' | 'brand'>): Set<Band> {
  const text = `${item.brand} ${item.name} ${item.model}`.toLowerCase();
  const out = new Set<Band>();
  for (const word of text.split(/[^a-z0-9α-ω]+/)) {
    const band = GEAR_WORDS[word];
    if (band) out.add(band);
  }
  // "H-alpha", "O-III", "S II" are two words.
  for (const word of text.split(/\s+/)) {
    const band = GEAR_WORDS[squash(word)];
    if (band) out.add(band);
  }
  const joined = squash(text);
  if (joined.includes('halpha')) out.add('ha');
  if (joined.includes('hbeta')) out.add('hb');
  return out;
}

/** The filter in the gear list a frame's filter name most likely is: same name first, else the only one of its band. */
export function suggestFilterGear(frameName: string, filters: readonly GearItem[]): GearItem | null {
  const key = squash(frameName);
  const byName = filters.filter(f => squash(f.name) === key);
  if (byName.length === 1) return byName[0]!;
  const band = frameBand(frameName);
  if (!band) return null;
  const byBand = filters.filter(f => gearBands(f).has(band));
  return byBand.length === 1 ? byBand[0]! : null;
}

/** The camera the frames name at this focal length (within 5 %), else the only one they name. */
export function suggestCameraMatch(seen: SeenGear['cameras'], focalLengthMm: number | null): string | null {
  const names = [...new Set(seen.map(c => c.name))];
  if (focalLengthMm && focalLengthMm > 0) {
    const near = [...new Set(seen.filter(c => c.focalMm !== null && Math.abs(c.focalMm - focalLengthMm) / focalLengthMm <= 0.05).map(c => c.name))];
    if (near.length === 1) return near[0]!;
  }
  return names.length === 1 ? names[0]! : null;
}

/** The filter names to offer: those the frames carry, then any already linked that the frames no longer show. */
export function filterNamesToLink(seen: SeenGear['filters'], linked: readonly OpticalConfigFilter[]): string[] {
  const names = seen.map(f => f.name).filter(n => n !== '');
  for (const f of linked) if (!names.some(n => n.toLowerCase() === f.match.toLowerCase())) names.push(f.match);
  return names;
}

/** The gear item linked to a frame's filter name in a configuration, or null. */
export function linkedFilter(config: Pick<TelescopeOpticalConfig, 'filters'>, frameName: string, gear: readonly GearItem[]): GearItem | null {
  const link = config.filters.find(f => f.match.toLowerCase() === frameName.trim().toLowerCase());
  return link ? gear.find(g => g.id === link.gearId) ?? null : null;
}

/** A configuration's gear, resolved: the items themselves, each null when not set or no longer in the list. */
export function configGear(config: TelescopeOpticalConfig, gear: readonly GearItem[]) {
  const byId = (id: string | null) => (id ? gear.find(g => g.id === id) ?? null : null);
  return {
    scope: byId(config.scopeGearId),
    reducer: byId(config.reducerGearId),
    camera: byId(config.cameraGearId),
    filters: config.filters.flatMap(f => {
      const item = byId(f.gearId);
      return item ? [{ match: f.match, item }] : [];
    }),
  };
}

/**
 * One night's hardware as a line: the tube, the reducer, the camera, then the filters the night's frames used, each by
 * the filter it is linked to (else as the frames name it). The configuration's camera only when the night's FITS name
 * it (or the configuration does not say which name); a night shot with another camera shows the name its FITS give.
 */
export function nightGearParts(
  config: TelescopeOpticalConfig | null,
  gear: readonly GearItem[],
  fileCamera: string | null,
  nightFilters: readonly string[],
): string[] {
  const g = config ? configGear(config, gear) : null;
  const parts: string[] = [];
  if (g?.scope) parts.push(gearLabel(g.scope));
  if (g?.reducer) parts.push(gearLabel(g.reducer));
  const sameCamera = !config?.cameraMatch || !fileCamera || config.cameraMatch.toLowerCase() === fileCamera.toLowerCase();
  if (g?.camera && sameCamera) parts.push(gearLabel(g.camera));
  else if (fileCamera) parts.push(fileCamera);
  const filters = [...new Set(nightFilters.map(f => f.trim()).filter(Boolean))]
    .map(name => {
      const item = config ? linkedFilter(config, name, gear) : null;
      return item ? gearLabel(item) : name;
    });
  if (filters.length > 0) parts.push(filters.join(', '));
  return parts;
}
