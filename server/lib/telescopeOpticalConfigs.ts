/**
 * Optical configuration rows attached to a telescope profile. One profile can
 * carry several — e.g. a bare OTA imaged through an ASIAIR both natively and
 * through a 0.8x reducer/flattener, each a distinct focal length (and
 * possibly sensor/pixel pitch, if the camera changed too). Only meaningful
 * for `other`/`asiair` kinds, the two with no known fixed field of view in
 * `FOV_PROFILES` (client-side, src/lib/telescopeFov.ts) — a supported
 * smart-telescope kind always uses its lookup entry instead, regardless of
 * what's stored here.
 *
 * Unlike telescopeTransports (whose "active" one is picked automatically by
 * reachability), there's no way to auto-detect which optical train is
 * physically mounted right now — `telescopeProfiles.activeOpticalConfigId` is
 * a plain user choice, set explicitly.
 */
import { randomUUID } from 'crypto';
import db from './db.js';
import { forgetBorrowedScaleMetrics } from './frameAnalysis/cache.js';

/** One filter of a train: the gear item, and the name the frames give it ("H", "OIII"), as the library shows it. */
export interface OpticalConfigFilter {
  gearId: string;
  match: string;
}

/**
 * What a train is made of, as gear (lib/gear.ts): the tube, the reducer, the camera and the filters. Each is optional:
 * a configuration is still only a focal length and a sensor until the owner says more. `cameraMatch` is the name the
 * camera writes in its FITS (INSTRUME), which tells the configuration's camera apart from another on the same rig.
 */
export interface OpticalConfigGear {
  scopeGearId: string | null;
  reducerGearId: string | null;
  cameraGearId: string | null;
  cameraMatch: string | null;
  filters: OpticalConfigFilter[];
}

export const MAX_CONFIG_FILTERS = 16;
export const MAX_MATCH_LENGTH = 80;

export interface TelescopeOpticalConfig extends OpticalConfigGear {
  id: string;
  profileId: string;
  /** e.g. "Native", "0.8x Reducer". */
  name: string;
  focalLengthMm: number;
  sensorWidthMm: number;
  sensorHeightMm: number;
  /** Pixel pitch in microns. Optional — only drives the arcsec/pixel readout. */
  pixelSizeUm: number | null;
  createdAt: string;
}

interface TelescopeOpticalConfigRow {
  id: string;
  profileId: string;
  name: string;
  focalLengthMm: number;
  sensorWidthMm: number;
  sensorHeightMm: number;
  pixelSizeUm: number | null;
  createdAt: string;
  scopeGearId: string | null;
  reducerGearId: string | null;
  cameraGearId: string | null;
  cameraMatch: string | null;
  filtersJson: string | null;
}

const stmts = {
  getByProfile: db.prepare<[string], TelescopeOpticalConfigRow>(
    'SELECT * FROM telescopeOpticalConfigs WHERE profileId = ? ORDER BY createdAt ASC',
  ),
  getById: db.prepare<[string], TelescopeOpticalConfigRow>(
    'SELECT * FROM telescopeOpticalConfigs WHERE id = ?',
  ),
  insert: db.prepare(
    `INSERT INTO telescopeOpticalConfigs
       (id, profileId, name, focalLengthMm, sensorWidthMm, sensorHeightMm, pixelSizeUm, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ),
  update: db.prepare(
    `UPDATE telescopeOpticalConfigs
        SET name = ?, focalLengthMm = ?, sensorWidthMm = ?, sensorHeightMm = ?, pixelSizeUm = ?
      WHERE id = ?`,
  ),
  delete: db.prepare('DELETE FROM telescopeOpticalConfigs WHERE id = ?'),
  setGear: db.prepare(
    `UPDATE telescopeOpticalConfigs
        SET scopeGearId = ?, reducerGearId = ?, cameraGearId = ?, cameraMatch = ?, filtersJson = ?
      WHERE id = ?`,
  ),
  all: db.prepare<[], TelescopeOpticalConfigRow>('SELECT * FROM telescopeOpticalConfigs'),
  /** Read straight from the table: lib/gear.ts imports this file, so this one cannot import it back. */
  gearKind: db.prepare<[string], { kind: string }>('SELECT kind FROM gearItems WHERE id = ?'),
  clearActiveIfMatches: db.prepare(
    'UPDATE telescopeProfiles SET activeOpticalConfigId = NULL WHERE activeOpticalConfigId = ?',
  ),
};

function parseFilters(json: string | null): OpticalConfigFilter[] {
  try {
    const parsed: unknown = JSON.parse(json ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((f: unknown) => {
      if (typeof f !== 'object' || f === null) return [];
      const { gearId, match } = f as Record<string, unknown>;
      return typeof gearId === 'string' && typeof match === 'string' ? [{ gearId, match }] : [];
    });
  } catch {
    return [];
  }
}

function rowToConfig(row: TelescopeOpticalConfigRow): TelescopeOpticalConfig {
  return {
    id: row.id,
    profileId: row.profileId,
    name: row.name,
    focalLengthMm: row.focalLengthMm,
    sensorWidthMm: row.sensorWidthMm,
    sensorHeightMm: row.sensorHeightMm,
    pixelSizeUm: row.pixelSizeUm ?? null,
    createdAt: row.createdAt,
    scopeGearId: row.scopeGearId ?? null,
    reducerGearId: row.reducerGearId ?? null,
    cameraGearId: row.cameraGearId ?? null,
    cameraMatch: row.cameraMatch ?? null,
    filters: parseFilters(row.filtersJson),
  };
}

export class OpticalGearError extends Error {}

/** Check each gear id names gear of the right kind, and tidy the filter list. Throws OpticalGearError. */
function cleanGear(gear: OpticalConfigGear): OpticalConfigGear {
  const check = (id: string | null, kind: string, label: string): string | null => {
    if (id === null || id === '') return null;
    if (stmts.gearKind.get(id)?.kind !== kind) throw new OpticalGearError(`The ${label} is not ${kind} gear`);
    return id;
  };
  const seen = new Set<string>();
  const filters: OpticalConfigFilter[] = [];
  for (const f of gear.filters) {
    const match = f.match.replace(/\s+/g, ' ').trim().slice(0, MAX_MATCH_LENGTH);
    if (!match || seen.has(match.toLowerCase())) continue;
    seen.add(match.toLowerCase());
    filters.push({ gearId: check(f.gearId, 'filter', 'filter') ?? '', match });
  }
  if (filters.length > MAX_CONFIG_FILTERS) throw new OpticalGearError(`At most ${MAX_CONFIG_FILTERS} filters`);
  const cameraMatch = gear.cameraMatch?.trim().slice(0, MAX_MATCH_LENGTH) || null;
  return {
    scopeGearId: check(gear.scopeGearId, 'ota', 'telescope tube'),
    reducerGearId: check(gear.reducerGearId, 'reducer', 'reducer'),
    cameraGearId: check(gear.cameraGearId, 'camera', 'camera'),
    cameraMatch,
    filters: filters.filter(f => f.gearId !== ''),
  };
}

function writeGear(id: string, gear: OpticalConfigGear): void {
  stmts.setGear.run(gear.scopeGearId, gear.reducerGearId, gear.cameraGearId, gear.cameraMatch, JSON.stringify(gear.filters), id);
}

const NO_GEAR: OpticalConfigGear = { scopeGearId: null, reducerGearId: null, cameraGearId: null, cameraMatch: null, filters: [] };

/** Drop a deleted gear item from every configuration that used it (lib/gear.ts calls this when gear is deleted). */
export function forgetGearInOpticalConfigs(gearId: string): void {
  for (const c of stmts.all.all().map(rowToConfig)) {
    const uses = c.scopeGearId === gearId || c.reducerGearId === gearId || c.cameraGearId === gearId || c.filters.some(f => f.gearId === gearId);
    if (!uses) continue;
    writeGear(c.id, {
      scopeGearId: c.scopeGearId === gearId ? null : c.scopeGearId,
      reducerGearId: c.reducerGearId === gearId ? null : c.reducerGearId,
      cameraGearId: c.cameraGearId === gearId ? null : c.cameraGearId,
      cameraMatch: c.cameraGearId === gearId ? null : c.cameraMatch,
      filters: c.filters.filter(f => f.gearId !== gearId),
    });
  }
}

/** Only the gear fields a caller actually sent. */
function pickGear(data: Partial<OpticalConfigGear>): Partial<OpticalConfigGear> {
  const out: Partial<OpticalConfigGear> = {};
  if (data.scopeGearId !== undefined) out.scopeGearId = data.scopeGearId;
  if (data.reducerGearId !== undefined) out.reducerGearId = data.reducerGearId;
  if (data.cameraGearId !== undefined) out.cameraGearId = data.cameraGearId;
  if (data.cameraMatch !== undefined) out.cameraMatch = data.cameraMatch;
  if (data.filters !== undefined) out.filters = data.filters;
  return out;
}

export function getOpticalConfigsForProfile(profileId: string): TelescopeOpticalConfig[] {
  return stmts.getByProfile.all(profileId).map(rowToConfig);
}

export function getOpticalConfigById(id: string): TelescopeOpticalConfig | null {
  const row = stmts.getById.get(id);
  return row ? rowToConfig(row) : null;
}

export function addOpticalConfig(
  profileId: string,
  data: { name: string; focalLengthMm: number; sensorWidthMm: number; sensorHeightMm: number; pixelSizeUm?: number | null } & Partial<OpticalConfigGear>,
): TelescopeOpticalConfig {
  const gear = cleanGear({ ...NO_GEAR, ...pickGear(data) });
  const config: TelescopeOpticalConfig = {
    id: randomUUID(),
    profileId,
    name: data.name,
    focalLengthMm: data.focalLengthMm,
    sensorWidthMm: data.sensorWidthMm,
    sensorHeightMm: data.sensorHeightMm,
    pixelSizeUm: data.pixelSizeUm ?? null,
    createdAt: new Date().toISOString(),
    ...gear,
  };
  stmts.insert.run(
    config.id, config.profileId, config.name,
    config.focalLengthMm, config.sensorWidthMm, config.sensorHeightMm, config.pixelSizeUm,
    config.createdAt,
  );
  writeGear(config.id, gear);
  // A second configuration can change which one a night resolves to.
  forgetBorrowedScaleMetrics();
  return config;
}

export function updateOpticalConfig(
  id: string,
  data: Partial<Pick<TelescopeOpticalConfig, 'name' | 'focalLengthMm' | 'sensorWidthMm' | 'sensorHeightMm' | 'pixelSizeUm'> & OpticalConfigGear>,
): TelescopeOpticalConfig | null {
  const existing = stmts.getById.get(id);
  if (!existing) return null;
  const current = rowToConfig(existing);
  const gear = cleanGear({ ...NO_GEAR, ...pickGear(current), ...pickGear(data) });
  const merged: TelescopeOpticalConfig = { ...current, ...data, ...gear };
  stmts.update.run(
    merged.name, merged.focalLengthMm, merged.sensorWidthMm, merged.sensorHeightMm, merged.pixelSizeUm,
    id,
  );
  writeGear(id, gear);
  if (merged.focalLengthMm !== current.focalLengthMm || merged.pixelSizeUm !== current.pixelSizeUm) forgetBorrowedScaleMetrics();
  const refreshed = stmts.getById.get(id);
  return refreshed ? rowToConfig(refreshed) : null;
}

/** Deletes a config. If it was the profile's active pick, clears that back to
 *  NULL (falls back to the oldest remaining config, or a generic default with
 *  none left) rather than leaving a dangling reference. */
export function deleteOpticalConfig(id: string): boolean {
  const existing = stmts.getById.get(id);
  if (!existing) return false;
  stmts.delete.run(id);
  stmts.clearActiveIfMatches.run(id);
  forgetBorrowedScaleMetrics();
  return true;
}
