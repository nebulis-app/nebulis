/**
 * A telescope's hardware and what its frames say. The rig (tube, camera, filter wheel and filters, focuser, rotator) is
 * gear attached to the telescope (GearItem.telescopeId); an optical configuration only adds its reducer. The camera and
 * each filter carry the name the frames give them (`specs.frameName`: INSTRUME, FILTER), which links a night's frames
 * to them. Suggestions here are ones the owner confirms in Settings → Telescopes; nothing is linked without them.
 */
import { gearLabel, type GearItem, type GearKind } from './api/gear';
import { bandForFilterName, FILTER_TYPES, type FilterType } from './filterBands';
import type { SeenGear, TelescopeOpticalConfig } from './api/telescopes';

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
export function gearBands(item: Pick<GearItem, 'name' | 'model' | 'brand'> & { specs?: GearItem['specs'] }): Set<Band> {
  // The bands the owner typed for it count too: "Ha/OIII" on a dual-band filter called "D1".
  const bands = typeof item.specs?.bandsNm === 'string' ? item.specs.bandsNm : '';
  const text = `${item.brand} ${item.name} ${item.model} ${bands}`.toLowerCase();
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

const NARROW_BANDS: ReadonlySet<Band> = new Set(['ha', 'oiii', 'sii', 'hb']);

/** What a filter's name alone says it is, or null when it says nothing ("SV220"). */
function typeInName(name: string): FilterType | null {
  const words = name.toLowerCase().split(/[\s/_,+()]+/).map(w => w.replace(/[-.]/g, ''));
  if (words.some(w => ['tri', 'triband'].includes(w))) return 'triBand';
  if (words.some(w => ['lpro', 'cls'].includes(w))) return 'lightPollution';
  if (words.some(w => ['uvir', 'uv', 'ir', 'ircut', 'uvircut'].includes(w))) return 'uvir';
  const band = bandForFilterName(name);
  if (band !== 'narrowband') return band;
  // A bandwidth or the bare word says narrow, not how many bands.
  const vague = words.every(w => bandForFilterName(w) !== 'narrowband' || /^\d+nm$/.test(w) || ['nb', 'narrowband', 'nii', 'n2'].includes(w));
  return vague ? 'narrowband' : 'dualBand';
}

/**
 * What a filter passes: the type its owner chose, else what its name and bands say, else what the frames call it.
 * The frames come last because a color camera's dual-band "D1" is often filed as "H". Null when nothing says.
 */
export function filterTypeOf(item: Pick<GearItem, 'name' | 'model' | 'brand' | 'specs'>): FilterType | null {
  const said = FILTER_TYPES.find(type => type === item.specs.type);
  if (said) return said;
  const bands = gearBands(item);
  const narrow = [...bands].filter(b => NARROW_BANDS.has(b)).length;
  if (narrow > 2) return 'triBand';
  if (narrow === 2) return 'dualBand';
  if (narrow === 1) return 'narrowband';
  if (bands.size > 0) return 'broadband';
  const named = typeInName(`${item.name} ${item.model}`.trim());
  if (named) return named;
  const frameName = frameNameOf(item);
  if (!frameName) return null;
  const frame = frameBand(frameName);
  if (frame) return NARROW_BANDS.has(frame) ? 'narrowband' : 'broadband';
  return typeInName(frameName);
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

/** The name the frames give a camera or a filter, from its gear. */
export function frameNameOf(item: Pick<GearItem, 'specs'>): string | null {
  const v = item.specs.frameName;
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

/** The filter names to offer: those the frames carry, then any the rig's filters are named by that the frames no longer show. */
export function filterNamesToLink(seen: SeenGear['filters'], rigFilters: readonly GearItem[]): string[] {
  const names = seen.map(f => f.name).filter(n => n !== '');
  for (const f of rigFilters) {
    const name = frameNameOf(f);
    if (name && !names.some(n => n.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  return names;
}

/** The single-item parts of a rig, in the order they are listed. */
export const RIG_SLOTS: readonly GearKind[] = ['ota', 'camera', 'filterWheel', 'focuser', 'rotator', 'mount'];

/** Colour or mono: what the owner said for the camera, else what its model says ("ASI585MC" colour, "ASI2600MM" mono).
 *  Mirrors server/lib/telescopeRig.ts sensorTypeOfCamera. */
export function cameraSensorType(camera: Pick<GearItem, 'name' | 'model' | 'specs'>): 'color' | 'mono' | null {
  const said = camera.specs.sensorType;
  if (said === 'color' || said === 'mono') return said;
  const text = `${camera.name} ${camera.model} ${typeof camera.specs.frameName === 'string' ? camera.specs.frameName : ''}`;
  if (/\d+\s?MM\b/i.test(text)) return 'mono';
  if (/\d+\s?MC\b/i.test(text)) return 'color';
  return null;
}

/** A telescope's hardware: the gear attached to it and not archived, by kind. */
export function rigGear(telescopeId: string | null | undefined, gear: readonly GearItem[]) {
  const mine = telescopeId ? gear.filter(g => g.telescopeId === telescopeId && g.archivedAt === null) : [];
  const first = (kind: GearKind) => mine.find(g => g.kind === kind) ?? null;
  return {
    tube: first('ota'),
    cameras: mine.filter(g => g.kind === 'camera'),
    wheel: first('filterWheel'),
    focuser: first('focuser'),
    rotator: first('rotator'),
    mount: first('mount'),
    filters: mine.filter(g => g.kind === 'filter'),
  };
}

/** The rig's filter the frames call `frameName`, or null. */
export function filterForFrameName(filters: readonly GearItem[], frameName: string): GearItem | null {
  const key = frameName.trim().toLowerCase();
  return filters.find(f => frameNameOf(f)?.toLowerCase() === key) ?? null;
}

/** The rig's camera a night was shot with: the one its FITS name, else the rig's only camera. */
export function cameraForNight(cameras: readonly GearItem[], fileCamera: string | null): GearItem | null {
  if (fileCamera) {
    const named = cameras.find(c => frameNameOf(c)?.toLowerCase() === fileCamera.toLowerCase());
    if (named) return named;
    if (cameras.some(c => frameNameOf(c))) return null;
  }
  return cameras.length === 1 ? cameras[0]! : null;
}

/**
 * One night's hardware as a line: the tube, the configuration's reducer, the camera, then the filters the night's
 * frames used, each by the filter its name is linked to (else as the frames name it). A night whose FITS name a camera
 * the rig does not have shows that name.
 */
export function nightGearParts(
  telescopeId: string | null | undefined,
  config: Pick<TelescopeOpticalConfig, 'reducerGearId'> | null,
  gear: readonly GearItem[],
  fileCamera: string | null,
  nightFilters: readonly string[],
): string[] {
  const rig = rigGear(telescopeId, gear);
  const reducer = config?.reducerGearId ? gear.find(g => g.id === config.reducerGearId) ?? null : null;
  const camera = cameraForNight(rig.cameras, fileCamera);
  const parts: string[] = [];
  if (rig.tube) parts.push(gearLabel(rig.tube));
  if (reducer) parts.push(gearLabel(reducer));
  if (camera) parts.push(gearLabel(camera));
  else if (fileCamera) parts.push(fileCamera);
  const filters = [...new Set(nightFilters.map(f => f.trim()).filter(Boolean))]
    .map(name => {
      const item = filterForFrameName(rig.filters, name);
      return item ? gearLabel(item) : name;
    });
  if (filters.length > 0) parts.push(filters.join(', '));
  return parts;
}
