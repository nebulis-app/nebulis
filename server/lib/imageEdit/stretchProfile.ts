/**
 * What kind of object a picture is, for the stretch. One curve cannot serve a galaxy with a bright core and faint arms, a
 * large faint nebula and a bright one, so each gets its own start: where the sky lands, where the black point sits, how much
 * the faint part is lifted, how much room the bright part is given (`lift` and `shoulder`, see `shapeLevel`) and how far a burned
 * core is brought back (`coreProtect`: a galaxy's disk goes flat with as much as a nebula's core needs). `coreDetail` brings a broad core
 * that is far too bright into range: nearly all the way for the smooth core of a galaxy or a cluster, 0.6 for a nebula, whose core turns gray and
 * gritty with more.
 * The lift is kept small: more of it brings dark lanes and bright gas together, which looks like fog.
 * `standard` is what an object the catalog does not know gets.
 */
export type StretchProfileId = 'standard' | 'galaxy' | 'faintNebula' | 'brightNebula' | 'cluster';

export interface StretchProfile { background: number; blackSigma: number; lift: number; shoulder: number; coreProtect: number; coreCurve: boolean; coreDetail: number }

export const STRETCH_PROFILES: Record<StretchProfileId, StretchProfile> = {
  standard: { background: 0.12, blackSigma: 1.5, lift: 0, shoulder: 0, coreProtect: 0.5, coreCurve: true, coreDetail: 0.6 },
  galaxy: { background: 0.11, blackSigma: 1.3, lift: 0.2, shoulder: 0.45, coreProtect: 0.35, coreCurve: true, coreDetail: 0.8 },
  faintNebula: { background: 0.12, blackSigma: 1.2, lift: 0.25, shoulder: 0.15, coreProtect: 0.5, coreCurve: true, coreDetail: 0.6 },
  brightNebula: { background: 0.11, blackSigma: 1.5, lift: 0, shoulder: 0.55, coreProtect: 0.85, coreCurve: true, coreDetail: 0.6 },
  cluster: { background: 0.1, blackSigma: 1.8, lift: 0, shoulder: 0.3, coreProtect: 0.6, coreCurve: true, coreDetail: 1 },
};

/**
 * Auto's color strength once the colors are calibrated. The stretch keeps the ratio between a pixel's colors as the camera measured it, which a screen shows
 * stronger than it is. Starlight is nearly white, so there it turns a galaxy orange and hot stars royal blue. A nebula's red and teal are strong to begin with.
 */
export const SATURATION: Record<StretchProfileId, number> = { standard: 1, galaxy: 0.75, faintNebula: 1, brightNebula: 1, cluster: 0.75 };

export const STRETCH_PROFILE_IDS = Object.keys(STRETCH_PROFILES) as StretchProfileId[];

const GALAXIES = new Set(['G', 'GPair', 'GTrpl', 'GGroup']);
const NEBULAE = new Set(['Neb', 'HII', 'EmN', 'RfN', 'DrkN', 'SNR', 'Cl+N']);
const CLUSTERS = new Set(['OCl', 'GCl', '*Ass']);
/** A nebula this bright (catalog magnitude) has a core that a faint-nebula stretch would blow out. */
const BRIGHT_NEBULA_MAGNITUDE = 8;

/** The profile for a catalog entry (OpenNGC type code and magnitude). Null, or a type with no profile, is `standard`. */
export function profileFor(entry: { typeCode: string; magnitude: number | null } | null | undefined): StretchProfileId {
  if (!entry) return 'standard';
  const { typeCode, magnitude } = entry;
  if (GALAXIES.has(typeCode)) return 'galaxy';
  if (CLUSTERS.has(typeCode)) return 'cluster';
  // A planetary nebula is small and bright for its size, whatever its catalog magnitude says.
  if (typeCode === 'PN') return 'brightNebula';
  if (NEBULAE.has(typeCode)) return magnitude !== null && magnitude <= BRIGHT_NEBULA_MAGNITUDE ? 'brightNebula' : 'faintNebula';
  return 'standard';
}
