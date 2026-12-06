/**
 * What a share page shows, built from the library and projected down to what may leave the server.
 *
 * Nothing here carries a site's coordinates, a file name or path, a telescope's address or credentials: the page is
 * built from this object alone (sharePage.ts), so a field that is not in `SharePageData` cannot reach a visitor.
 */
import { getProcessedImageRecord, type ProcessedImageRecord } from '../library/processed.js';
import { getProcessingRun, getRunDates } from '../library/processingRuns.js';
import { stmts as objectStmts } from '../library/objects.js';
import { getIntegrationBreakdown } from '../library/integration.js';
import { resolveSessionOptics } from '../library/sessionOptics.js';
import { getOpticalConfigsForProfile, type TelescopeOpticalConfig } from '../telescopeOpticalConfigs.js';
import { getGear, listGear, type GearItem } from '../gear.js';
import { getProfileById } from '../telescopes.js';
import { parseWcs, pixelToSky, type Wcs } from '../annotate/wcs.js';
import db from '../db.js';
import type { ShareBlock } from './shareConstants.js';

export interface ShareAcquisitionRow {
  /** Filter name, or null for no filter. */
  filter: string | null;
  /** The filter it is, when the optical configuration links that name to one ("Antlia Ha 3nm"). */
  filterGear?: string | null;
  frames: number;
  exposureSec: number;
}

export interface ShareAbout {
  /** The library's description of the object (from Wikipedia, in English), or null. */
  description: string | null;
  wikiUrl: string | null;
  distanceLy: number | null;
  magnitude: number | null;
  sizeArcmin: string | null;
  /** Galactic longitude and latitude, degrees: where the object lies as seen from the Sun in the Milky Way. */
  galactic: { l: number; b: number } | null;
  /** Inside the Milky Way, in the Local Group, or beyond it; null when the distance is not known. */
  where: 'milkyWay' | 'localGroup' | 'beyond' | null;
}

export interface ShareGear {
  /** The telescope's name as the owner gave it, and its model. Never its address. */
  telescope: string;
  model: string | null;
  /** The optical configuration used ("0.8x reducer") and its focal length. */
  optics: string | null;
  focalLengthMm: number | null;
  /** The rig's hardware by gear name, when the owner said: the telescope's own, and the configuration's reducer. */
  tube?: string | null;
  reducer?: string | null;
  camera?: string | null;
  filterWheel?: string | null;
  focuser?: string | null;
  rotator?: string | null;
  mount?: string | null;
}

export interface ShareSky {
  /** Centre of the image, degrees. */
  raDeg: number;
  decDeg: number;
  widthDeg: number;
  heightDeg: number;
  scaleArcsec: number;
  /** Where the image's top points, east of north, degrees. */
  upDeg: number;
}

export interface SharePageData {
  title: string;
  object: { name: string; catalogId: string | null; type: string | null; constellation: string | null };
  /** The nights the image was made from, oldest first. */
  nights: string[];
  /** Only the blocks the owner kept; a hidden block is null, so it cannot be shown by mistake. */
  acquisition: { rows: ShareAcquisitionRow[]; frames: number; exposureSec: number } | null;
  gear: ShareGear[] | null;
  sky: ShareSky | null;
  about: ShareAbout | null;
  processing: { software: string | null; notes: string | null } | null;
  note: string;
  imageWidth: number | null;
  imageHeight: number | null;
}

const wcsStmt = db.prepare<[string], { wcsJson: string }>('SELECT wcsJson FROM fileWcs WHERE relPath = ?');

/** The nights an image was made from: its own night, its run's nights, or every night of the object. */
export function imageNights(record: Pick<ProcessedImageRecord, 'objectId' | 'date' | 'runId'>): string[] {
  if (record.date) return [record.date];
  const run = getRunDates(record.runId);
  if (run && run.length > 0) return run;
  return objectStmts.getSessions.all(record.objectId).map(s => s.date);
}

/** `00h 42m 44.3s` / `+41° 16′ 09″` as stored on library objects, in degrees. */
export function parseSexagesimal(value: string | null, hours: boolean): number | null {
  if (!value) return null;
  const parts = value.match(/[-+−]?\d+(?:\.\d+)?/g);
  if (!parts || parts.length === 0) return null;
  const sign = /^\s*[-−]/.test(value) ? -1 : 1;
  const [a, b = '0', c = '0'] = parts.map(p => p.replace(/^[-+−]/, ''));
  const v = Number(a) + Number(b) / 60 + Number(c) / 3600;
  return Number.isFinite(v) ? sign * v * (hours ? 15 : 1) : null;
}

/** J2000 equatorial to galactic coordinates (the IAU rotation, Hipparcos values), degrees. */
export function galacticOf(raDeg: number, decDeg: number): { l: number; b: number } {
  const r = Math.PI / 180;
  const ra = raDeg * r;
  const dec = decDeg * r;
  const x = Math.cos(dec) * Math.cos(ra);
  const y = Math.cos(dec) * Math.sin(ra);
  const z = Math.sin(dec);
  const gx = -0.0548755604 * x - 0.8734370902 * y - 0.4838350155 * z;
  const gy = 0.4941094279 * x - 0.4448296300 * y + 0.7469822445 * z;
  const gz = -0.8676661490 * x - 0.1980763734 * y + 0.4559837762 * z;
  return { l: ((Math.atan2(gy, gx) / r) + 360) % 360, b: Math.asin(Math.max(-1, Math.min(1, gz))) / r };
}

/** The Milky Way's disc spans about 100,000 light-years; the Local Group about 10 million. */
function whereOf(distanceLy: number | null): ShareAbout['where'] {
  if (distanceLy === null || !(distanceLy > 0)) return null;
  if (distanceLy < 150_000) return 'milkyWay';
  return distanceLy < 5_000_000 ? 'localGroup' : 'beyond';
}

/** Angular position of `to` seen from `from`, east of north, degrees. */
function positionAngle(from: { raDeg: number; decDeg: number }, to: { raDeg: number; decDeg: number }): number {
  const r = Math.PI / 180;
  const dRa = (to.raDeg - from.raDeg) * r;
  const y = Math.sin(dRa) * Math.cos(to.decDeg * r);
  const x = Math.cos(from.decDeg * r) * Math.sin(to.decDeg * r) - Math.sin(from.decDeg * r) * Math.cos(to.decDeg * r) * Math.cos(dRa);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

export function skyOf(wcs: Wcs): ShareSky {
  const cx = wcs.width / 2;
  const cy = wcs.height / 2;
  const centre = pixelToSky(wcs, cx, cy);
  // One step up the picture (y counts down from the top in pixelToSky's picture coordinates).
  const up = pixelToSky(wcs, cx, cy - 10);
  const scaleDeg = Math.sqrt(Math.abs(wcs.cd.cd11 * wcs.cd.cd22 - wcs.cd.cd12 * wcs.cd.cd21));
  return {
    raDeg: centre.raDeg,
    decDeg: centre.decDeg,
    widthDeg: scaleDeg * wcs.width,
    heightDeg: scaleDeg * wcs.height,
    scaleArcsec: scaleDeg * 3600,
    upDeg: positionAngle(centre, up),
  };
}

function storedWcs(relPath: string): Wcs | null {
  const row = wcsStmt.get(relPath);
  if (!row) return null;
  try { return parseWcs(JSON.parse(row.wcsJson)); } catch { return null; }
}

/** "Antlia Ha 3nm": the gear's name, led by its brand when the name does not already say it. */
function gearName(item: GearItem | null): string | null {
  if (!item) return null;
  return item.brand && !item.name.toLowerCase().includes(item.brand.toLowerCase()) ? `${item.brand} ${item.name}` : item.name;
}

// The camera named in a night's FITS comes with the telescope's hardware; a server without that column has none.
const hasFileCamera = (db.prepare("SELECT name FROM pragma_table_info('librarySessions')").all() as { name: string }[])
  .some(c => c.name === 'fileCamera');
const nightCamera: { get(objectId: string, date: string): { fileCamera: string | null } | undefined } = hasFileCamera
  ? db.prepare<[string, string], { fileCamera: string | null }>('SELECT fileCamera FROM librarySessions WHERE objectId = ? AND date = ?')
  : { get: () => undefined };

const frameNameOf = (item: GearItem): string | null =>
  typeof item.specs.frameName === 'string' && item.specs.frameName.trim() !== '' ? item.specs.frameName.trim() : null;

/**
 * The rigs of the nights, and the filter each frame filter name is linked to. A rig's hardware is gear attached to the
 * telescope; the night's optical configuration adds its reducer. The camera is the rig's one the night's FITS name
 * (else its only camera); a night shot with a camera the rig does not have shows the name its FITS give.
 */
export function gearOf(objectId: string, nights: string[]): { gear: ShareGear[]; filters: Map<string, string> } {
  const sessions = new Map(objectStmts.getSessions.all(objectId).map(s => [s.date, s]));
  const configs = new Map<string, TelescopeOpticalConfig[]>();
  const owned = listGear();
  const out = new Map<string, ShareGear>();
  const filters = new Map<string, string>();
  for (const night of nights) {
    const session = sessions.get(night);
    const telescopeId = session?.telescopeId ?? null;
    if (!telescopeId) continue;
    const profile = getProfileById(telescopeId);
    if (!profile) continue;
    if (!configs.has(telescopeId)) configs.set(telescopeId, getOpticalConfigsForProfile(telescopeId));
    const optics = resolveSessionOptics(telescopeId, session ?? null, configs);
    const config = optics.configId ? configs.get(telescopeId)?.find(c => c.id === optics.configId) ?? null : null;
    const rig = owned.filter(g => g.telescopeId === telescopeId);
    // Kinds as strings: the rig's own kinds (tube, filter wheel, focuser, rotator) and a configuration's reducer come with
    // the telescope's hardware; on a server without them these simply stay empty.
    const first = (kind: string) => rig.find(g => (g.kind as string) === kind) ?? null;
    const reducerGearId = (config as { reducerGearId?: string | null } | null)?.reducerGearId ?? null;
    const cameras = rig.filter(g => g.kind === 'camera');
    const fileCamera = nightCamera.get(objectId, night)?.fileCamera ?? null;
    const named = fileCamera ? cameras.find(c => frameNameOf(c)?.toLowerCase() === fileCamera.toLowerCase()) ?? null : null;
    const camera = named ?? (cameras.length === 1 && !(fileCamera && frameNameOf(cameras[0]!)) ? cameras[0]! : null);
    const gear: ShareGear = {
      telescope: profile.name,
      model: profile.model || null,
      optics: optics.configName,
      focalLengthMm: optics.focalLengthMm,
      tube: gearName(first('ota')),
      reducer: gearName(reducerGearId ? getGear(reducerGearId) : null),
      camera: gearName(camera) ?? fileCamera,
      filterWheel: gearName(first('filterWheel')),
      focuser: gearName(first('focuser')),
      rotator: gearName(first('rotator')),
      mount: gearName(first('mount')),
    };
    out.set(JSON.stringify(gear), gear);
    for (const f of rig.filter(g => g.kind === 'filter')) {
      const frameName = frameNameOf(f);
      const name = gearName(f);
      if (frameName && name && !filters.has(frameName.toLowerCase())) filters.set(frameName.toLowerCase(), name);
    }
  }
  return { gear: [...out.values()], filters };
}

export function acquisitionOf(objectId: string, nights: string[], filterGear: Map<string, string>): SharePageData['acquisition'] {
  const wanted = new Set(nights);
  const rows: ShareAcquisitionRow[] = [];
  for (const f of getIntegrationBreakdown(objectId).filters) {
    const used = f.nights.filter(n => wanted.has(n.date));
    const frames = used.reduce((s, n) => s + n.frames, 0);
    if (frames === 0) continue;
    rows.push({
      filter: f.filter,
      filterGear: f.filter ? filterGear.get(f.filter.toLowerCase()) ?? null : null,
      frames,
      exposureSec: used.reduce((s, n) => s + n.exposureSec, 0),
    });
  }
  return {
    rows,
    frames: rows.reduce((s, r) => s + r.frames, 0),
    exposureSec: rows.reduce((s, r) => s + r.exposureSec, 0),
  };
}

type ObjectRow = NonNullable<ReturnType<typeof objectStmts.getObject.get>>;

function aboutOf(object: ObjectRow | null, wcs: Wcs | null): ShareAbout {
  const ra = parseSexagesimal(object?.ra ?? null, true);
  const dec = parseSexagesimal(object?.dec ?? null, false);
  const centre = ra !== null && dec !== null ? { raDeg: ra, decDeg: dec } : wcs ? skyOf(wcs) : null;
  const distanceLy = object?.distanceLy ?? null;
  return {
    description: object?.description?.trim() || null,
    wikiUrl: object?.wikiUrl && /^https:\/\/[a-z]{2,3}\.wikipedia\.org\//.test(object.wikiUrl) ? object.wikiUrl : null,
    distanceLy,
    magnitude: object?.magnitude ?? null,
    sizeArcmin: object?.sizeArcmin ?? null,
    galactic: centre ? galacticOf(centre.raDeg, centre.decDeg) : null,
    where: whereOf(distanceLy),
  };
}

/** The page for a share, or null when its image is gone. */
/** One image as a link shows it: the image, what its page shows, and a title and note of its own when it has them. */
export interface SharedImage {
  processedImageId: string;
  blocks: ShareBlock[];
  /** Empty for the image's own title. */
  title: string;
  note: string;
}

export function buildShareData(share: SharedImage, image?: { width: number | null; height: number | null }): SharePageData | null {
  const record = getProcessedImageRecord(share.processedImageId);
  if (!record) return null;
  const object = objectStmts.getObject.get(record.objectId);
  const show = (b: ShareBlock) => share.blocks.includes(b);
  const nights = imageNights(record);
  const run = record.runId ? getProcessingRun(record.runId) : null;
  const wcs = show('sky') || show('about') ? storedWcs(record.path) : null;
  const rigs = show('gear') || show('acquisition') ? gearOf(record.objectId, nights) : null;
  const name = object?.objectName || object?.catalogId || record.objectId;
  return {
    title: share.title.trim() || record.title || name,
    object: {
      name,
      catalogId: object?.catalogId ?? null,
      type: object?.objectType ?? null,
      constellation: object?.constellation ?? null,
    },
    nights,
    // The filters' gear names belong to the rig block: hidden with it.
    acquisition: show('acquisition') ? acquisitionOf(record.objectId, nights, show('gear') && rigs ? rigs.filters : new Map()) : null,
    gear: show('gear') && rigs ? rigs.gear : null,
    sky: wcs && show('sky') ? skyOf(wcs) : null,
    about: show('about') ? aboutOf(object ?? null, wcs) : null,
    processing: show('processing')
      ? { software: run?.software || null, notes: (record.notes || run?.notes || '').trim() || null }
      : null,
    note: share.note,
    imageWidth: image?.width ?? null,
    imageHeight: image?.height ?? null,
  };
}
