/**
 * Library — image version history.
 *
 * Every superseded copy of a picture that was replaced in place (the editor's
 * Save, a rotate, a processed-image overwrite). The first push for a picture is
 * its untouched original and is never evicted; later pushes are its prior
 * edited states, at most `MAX_VERSIONS_PER_IMAGE` of them. Restores push the
 * version they displace, so a restore is itself reversible.
 *
 * Version files live under `{DATA_DIR}/image-versions/` with server-generated
 * names, never in the library: directory walkers never list them, a linked
 * folder is never given a sibling Nebulis invented, and a version is never
 * mistaken for a capture. The same reasoning kept `original-backups` out of the
 * library (`replaceFile.ts`); this store replaces it and imports its contents.
 *
 * A leaf by design: this module imports only db, paths, the file resolver and
 * node builtins. The modules that write pictures (`replaceFile.ts`,
 * `processed.ts`, `objects.ts`) import it, never the other way, so no import
 * cycle can form around the store.
 */
import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import db from '../db.js';
import { DATA_DIR } from '../paths.js';
import { resolveLibraryFile } from './fileResolver.js';

export const IMAGE_VERSIONS_DIR = path.join(DATA_DIR, 'image-versions');

/** Rows kept per picture, the original included. The original is never evicted. */
export const MAX_VERSIONS_PER_IMAGE = 20;

db.prepare(`CREATE TABLE IF NOT EXISTS imageVersions (
  id          TEXT PRIMARY KEY,
  ownerKey    TEXT NOT NULL,
  filename    TEXT NOT NULL,
  bytes       INTEGER NOT NULL DEFAULT 0,
  mimeType    TEXT NOT NULL DEFAULT '',
  createdAt   TEXT NOT NULL,
  isOriginal  INTEGER NOT NULL DEFAULT 0
)`).run();
db.prepare('CREATE INDEX IF NOT EXISTS idx_imageVersions_owner ON imageVersions(ownerKey, createdAt)').run();

export interface ImageVersionRow {
  id: string;
  ownerKey: string;
  filename: string;
  bytes: number;
  mimeType: string;
  createdAt: string;
  isOriginal: number;
}

/** What the History panel lists. `filename` stays internal: a caller serves it by id. */
export interface ImageVersionSummary {
  id: string;
  createdAt: string;
  bytes: number;
  mimeType: string;
  isOriginal: boolean;
  /** Holds the same bytes as the picture does now, so there is nothing to restore. */
  isCurrent: boolean;
}

export interface PushedVersion {
  id: string;
  bytes: number;
  /** True when this push created the picture's Original row (its first ever push). */
  isOriginal: boolean;
  /** Version ids evicted to honor the cap, oldest first. */
  evicted: string[];
}

const insertStmt = db.prepare<[string, string, string, number, string, string, number]>(
  'INSERT INTO imageVersions (id, ownerKey, filename, bytes, mimeType, createdAt, isOriginal) VALUES (?, ?, ?, ?, ?, ?, ?)',
);
const byOwnerStmt = db.prepare<[string], ImageVersionRow>(
  'SELECT id, ownerKey, filename, bytes, mimeType, createdAt, isOriginal FROM imageVersions WHERE ownerKey = ? ORDER BY createdAt DESC, rowid DESC',
);
const byIdStmt = db.prepare<[string], ImageVersionRow>(
  'SELECT id, ownerKey, filename, bytes, mimeType, createdAt, isOriginal FROM imageVersions WHERE id = ?',
);
const countByOwnerStmt = db.prepare<[string], { n: number }>(
  'SELECT COUNT(*) AS n FROM imageVersions WHERE ownerKey = ?',
);
const hasOriginalStmt = db.prepare<[string], { n: number }>(
  'SELECT COUNT(*) AS n FROM imageVersions WHERE ownerKey = ? AND isOriginal = 1',
);
const oldestEvictableStmt = db.prepare<[string, number], ImageVersionRow>(
  'SELECT id, ownerKey, filename, bytes, mimeType, createdAt, isOriginal FROM imageVersions WHERE ownerKey = ? AND isOriginal = 0 ORDER BY createdAt ASC, rowid ASC LIMIT ?',
);
const deleteByIdStmt = db.prepare<[string]>('DELETE FROM imageVersions WHERE id = ?');
const deleteByOwnerStmt = db.prepare<[string]>('DELETE FROM imageVersions WHERE ownerKey = ?');
const rekeyStmt = db.prepare<[string, string]>('UPDATE imageVersions SET ownerKey = ? WHERE ownerKey = ?');
const distinctOwnersStmt = db.prepare<[], { ownerKey: string }>('SELECT DISTINCT ownerKey FROM imageVersions');

/** The version-store key for a library picture. Null when the resolver refuses the path. */
export function ownerKeyForLibraryFile(relPath: string): string | null {
  // The resolver, not this module's own math, is the security boundary: a path
  // that would resolve outside the library (or an unknown `@src/` form) answers
  // null and gets no history rather than a key that could name anything.
  return resolveLibraryFile(relPath) ? `file:${relPath}` : null;
}

/** The version-store key for a processed image. Its id is a server-generated row key already. */
export function ownerKeyForProcessedImage(id: string): string {
  return `proc:${id}`;
}

function versionPath(id: string, filename: string): string {
  const abs = path.join(IMAGE_VERSIONS_DIR, filename);
  // The filename is one this module generated, but the row is data on disk like
  // any other: a corrupted or hand-edited row must not turn a read into a walk
  // outside the versions dir.
  if (!abs.startsWith(IMAGE_VERSIONS_DIR + path.sep)) {
    throw new Error(`Version ${id} names a file outside the versions dir`);
  }
  return abs;
}

/** A version's file, or null when the id is unknown, malformed or its file is gone. */
export function imageVersionFile(id: string): { abs: string; mimeType: string; bytes: number } | null {
  // Ids are server-generated (`ver_<ts>_<rand>`); anything with a separator, a
  // traversal or an encoded suffix fails this shape test before it reaches the
  // database, and an unknown id fails at the database anyway.
  if (!/^ver_\d+_[a-z0-9]+$/i.test(id)) return null;
  const row = byIdStmt.get(id);
  if (!row) return null;
  try {
    const abs = versionPath(row.id, row.filename);
    const stat = fs.statSync(abs);
    if (!stat.isFile()) return null;
    return { abs, mimeType: row.mimeType, bytes: row.bytes };
  } catch {
    return null;
  }
}

/** One version row, for a route that needs the owner before it acts. */
export function imageVersionById(id: string): ImageVersionRow | null {
  if (!/^ver_\d+_[a-z0-9]+$/i.test(id)) return null;
  return byIdStmt.get(id) ?? null;
}

/**
 * Copy the picture at `sourceAbs` into the store as a superseded version of
 * `ownerKey`, evicting the oldest non-original rows past the cap.
 *
 * The copy must land before the caller destroys the bytes it is replacing, and
 * callers rely on that: a throw here (unreadable source, unwritable store)
 * aborts the overwrite with the old file untouched. `keep` names a version that
 * must survive this push's eviction — a restore pushes the version it is
 * reinstating's neighbor, and evicting the very row the person just chose to
 * see again would delete it from under them.
 */
export function pushImageVersion(
  ownerKey: string,
  sourceAbs: string,
  mimeType: string,
  opts: { keep?: string } = {},
): PushedVersion {
  const stat = fs.statSync(sourceAbs);
  if (!stat.isFile()) throw new Error(`${sourceAbs} is not a file`);

  const id = `ver_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const ext = path.extname(sourceAbs).toLowerCase();
  const filename = `${id}${ext}`;
  fs.mkdirSync(IMAGE_VERSIONS_DIR, { recursive: true });
  const dest = path.join(IMAGE_VERSIONS_DIR, filename);
  // Copy, then verify the landed size, so a half-written copy never becomes a
  // version the History panel would happily restore.
  fs.copyFileSync(sourceAbs, dest);
  if (fs.statSync(dest).size !== stat.size) {
    fs.rmSync(dest, { force: true });
    throw new Error(`Version copy of ${sourceAbs} landed short; nothing was recorded`);
  }

  const isOriginal = (hasOriginalStmt.get(ownerKey)?.n ?? 0) === 0;
  insertStmt.run(id, ownerKey, filename, stat.size, mimeType, new Date().toISOString(), isOriginal ? 1 : 0);

  const evicted: string[] = [];
  let count = countByOwnerStmt.get(ownerKey)?.n ?? 1;
  while (count > MAX_VERSIONS_PER_IMAGE) {
    const candidates = oldestEvictableStmt.all(ownerKey, count - MAX_VERSIONS_PER_IMAGE);
    const victim = candidates.find(c => c.id !== opts.keep);
    if (!victim) break; // only the kept row is evictable; over cap until it is not the keep
    try { fs.rmSync(versionPath(victim.id, victim.filename), { force: true }); } catch { /* stuck file: leave the row so it is not forgotten */ break; }
    deleteByIdStmt.run(victim.id);
    evicted.push(victim.id);
    count--;
  }
  return { id, bytes: stat.size, isOriginal, evicted };
}

/** True when the version file holds exactly these bytes. Sizes first, so a mismatch costs no read. */
function versionHolds(row: ImageVersionRow, live: { size: number; digest: () => string }): boolean {
  if (row.bytes !== live.size) return false;
  try { return sha256FileSync(versionPath(row.id, row.filename)) === live.digest(); } catch { return false; }
}

/**
 * A picture's versions, newest first. Empty for a picture that was never replaced.
 * `liveAbs` is the picture as it is now: versions holding those bytes are marked current.
 */
export function listImageVersions(ownerKey: string, liveAbs?: string): ImageVersionSummary[] {
  let live: { size: number; digest: () => string } | null = null;
  if (liveAbs) {
    try {
      let digest: string | undefined;
      live = { size: fs.statSync(liveAbs).size, digest: () => (digest ??= sha256FileSync(liveAbs)) };
    } catch { /* the picture is gone: nothing is current */ }
  }
  return byOwnerStmt.all(ownerKey).map(row => ({
    id: row.id,
    createdAt: row.createdAt,
    bytes: row.bytes,
    mimeType: row.mimeType,
    isOriginal: row.isOriginal === 1,
    isCurrent: live !== null && versionHolds(row, live),
  }));
}

/** True when the picture has any version, for the gallery and media lists. */
export function hasImageVersions(ownerKey: string): boolean {
  return (countByOwnerStmt.get(ownerKey)?.n ?? 0) > 0;
}

/** Every owner key with at least one version, for the list builders' one lookup. */
export function ownerKeysWithVersions(): Set<string> {
  return new Set(distinctOwnersStmt.all().map(r => r.ownerKey));
}

/** The picture's Original version file, or null when it was never replaced. */
export function originalVersionFile(ownerKey: string): { id: string; abs: string; bytes: number; mimeType: string } | null {
  const original = byOwnerStmt.all(ownerKey).find(row => row.isOriginal === 1);
  if (!original) return null;
  try {
    const abs = versionPath(original.id, original.filename);
    fs.statSync(abs);
    return { id: original.id, abs, bytes: original.bytes, mimeType: original.mimeType };
  } catch {
    return null;
  }
}

/**
 * Drop one version: its file, then its row. The Original row is the safety net
 * this store exists for, so it is never a candidate — a caller that wants it
 * gone has a delete route to refuse first.
 */
export function deleteImageVersion(id: string): { bytes: number } | null {
  const row = byIdStmt.get(id);
  if (!row) return null;
  try { fs.rmSync(versionPath(row.id, row.filename), { force: true }); } catch { /* stuck file: the row below still goes, an orphan file is not a lie in the panel */ }
  deleteByIdStmt.run(id);
  return { bytes: row.bytes };
}

/**
 * Drop every version of a picture (a delete of the picture itself). Rows go
 * after their files, the same order `deleteProcessedImage` unlinks in, so a
 * crash between the two leaves an orphaned file rather than a row whose
 * restore would 404.
 */
export function dropImageVersions(ownerKey: string): void {
  for (const row of byOwnerStmt.all(ownerKey)) {
    try { fs.rmSync(versionPath(row.id, row.filename), { force: true }); } catch { /* best-effort */ }
  }
  deleteByOwnerStmt.run(ownerKey);
}

/**
 * A picture changed identity (a processed image moved into the library): its history follows it.
 */
export function rekeyImageVersions(oldOwnerKey: string, newOwnerKey: string): void {
  rekeyStmt.run(newOwnerKey, oldOwnerKey);
}

/**
 * Drop the history of every file of one linked source, by owner-key prefix. Called when
 * the source is unlinked: its `@src/<id>/…` relPath form can never resolve again, so the
 * rows would serve nothing for as long as the install lives. The owner set is one row per
 * edited picture, so the scan is small; `distinctOwnersStmt` is already in hand.
 */
export function dropImageVersionsByOwnerPrefix(prefix: string): number {
  let dropped = 0;
  for (const { ownerKey } of distinctOwnersStmt.all()) {
    if (!ownerKey.startsWith(prefix)) continue;
    dropImageVersions(ownerKey);
    dropped++;
  }
  return dropped;
}

/**
 * sha256 of a file's bytes, synchronous on purpose: the store hashes
 * picture-sized files (a few MB) on a user click, inside functions whose callers
 * are synchronous. The streaming `archiveDigest.sha256File` is for multi-GB
 * archives; this is not that case.
 */
export function sha256FileSync(abs: string): string {
  return createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
}

/**
 * Push the bytes a restore is about to displace, unless the same bytes are
 * already a version. Restoring back and forth between two states would
 * otherwise stack a duplicate row each time; the state is already preserved, so
 * the History panel would show the same picture twice for no reason. Sizes are
 * compared before hashing so the common case costs one stat per row, not a
 * full read.
 */
export function pushUnlessAlreadyStored(
  ownerKey: string,
  sourceAbs: string,
  mimeType: string,
  opts: { keep?: string } = {},
): PushedVersion | null {
  const digest = sha256FileSync(sourceAbs);
  const size = fs.statSync(sourceAbs).size;
  for (const row of byOwnerStmt.all(ownerKey)) {
    // A row of a different size cannot hold the same bytes; skip its read.
    if (row.bytes !== size) continue;
    try {
      if (sha256FileSync(versionPath(row.id, row.filename)) === digest) return null;
    } catch { /* a version whose file is gone cannot match; keep looking */ }
  }
  return pushImageVersion(ownerKey, sourceAbs, mimeType, opts);
}
