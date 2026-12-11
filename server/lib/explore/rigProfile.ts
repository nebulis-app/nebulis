/**
 * What "Tonight for this rig" knows about one telescope: its field in the chosen optical configuration, whether it
 * shoots narrowband, whether it flips at the meridian, and what the library holds for it (goals left, nights shot).
 *
 * The field follows src/lib/telescopeFov.ts's resolveFov for a registered telescope: a smart telescope by its kind
 * (KIND_FOV_DEG), an ASIAIR or other rig by the optical configuration asked for, else its active one, else its oldest.
 * The flip follows src/lib/meridianFlip.ts's flipSettingsFor.
 */
import db from '../db.js';
import { KIND_FOV_DEG } from '../companionGeometry.js';
import { getProfileById, type TelescopeProfile } from '../telescopes.js';
import { getOpticalConfigsForProfile, type TelescopeOpticalConfig } from '../telescopeOpticalConfigs.js';
import { DEFAULT_FLIP_PAUSE_MINUTES, getRig, getUsedFilterNames } from '../telescopeRig.js';
import { narrowbandCapableFor } from '../trainRate.js';
import { getIntegrationProgressForGoalObjects } from '../library/integration.js';
import { fovFromOptics } from './fit.js';
import type { GoalLeft, RigProfile } from './rigTonight.js';

export interface ResolvedRig extends RigProfile {
  telescope: TelescopeProfile;
  config: TelescopeOpticalConfig | null;
  /** The configurations the telescope can be switched to (empty for a smart telescope). */
  configs: TelescopeOpticalConfig[];
}

export function resolveRig(telescopeId: string, configId?: string): ResolvedRig | null {
  const telescope = getProfileById(telescopeId);
  if (!telescope) return null;
  const custom = telescope.kind === 'asiair' || telescope.kind === 'other';
  const configs = custom ? getOpticalConfigsForProfile(telescope.id) : [];
  const config = configs.find(c => c.id === configId)
    ?? configs.find(c => c.id === telescope.activeOpticalConfigId)
    ?? configs[0]
    ?? null;
  const fov = config
    ? fovFromOptics(config.focalLengthMm, config.sensorWidthMm, config.sensorHeightMm)
    : (KIND_FOV_DEG[telescope.kind] ?? null);

  const rig = getRig(telescope.id);
  const equatorial = custom && (rig.mount === 'equatorial' || (rig.mount === null && telescope.kind === 'asiair'));
  const filters = [...new Set([...rig.filters, ...getUsedFilterNames(telescope.id, 20)])];
  return {
    telescope,
    config,
    configs,
    fov,
    narrowbandCapable: narrowbandCapableFor(telescope.id),
    flipPauseMinutes: equatorial ? (rig.flipPauseMinutes ?? DEFAULT_FLIP_PAUSE_MINUTES) : null,
    filters,
  };
}

const nightsStmt = db.prepare<[string], { objectId: string; nights: number }>(
  'SELECT objectId, COUNT(*) AS nights FROM librarySessions WHERE telescopeId = ? GROUP BY objectId',
);

/** Nights this telescope shot, and goals with time left, keyed by catalog id (through the library's catalog ids). */
export async function libraryStateFor(
  telescopeId: string,
  catalogIdOf: Map<string, string>,
): Promise<{ nightsWithRig: Map<string, number>; goalsLeft: Map<string, GoalLeft[]> }> {
  const nightsWithRig = new Map<string, number>();
  for (const row of nightsStmt.all(telescopeId)) {
    const catalogId = catalogIdOf.get(row.objectId);
    if (catalogId) nightsWithRig.set(catalogId, (nightsWithRig.get(catalogId) ?? 0) + row.nights);
  }
  const goalsLeft = new Map<string, GoalLeft[]>();
  for (const progress of await getIntegrationProgressForGoalObjects()) {
    const catalogId = catalogIdOf.get(progress.objectId);
    if (!catalogId) continue;
    const open = progress.filters
      .filter(f => f.remainingSec > 0)
      .map(f => ({ filter: f.filter, remainingSec: f.remainingSec }));
    if (open.length > 0) goalsLeft.set(catalogId, [...(goalsLeft.get(catalogId) ?? []), ...open]);
  }
  return { nightsWithRig, goalsLeft };
}
