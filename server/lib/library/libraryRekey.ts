/**
 * Move a library object from one objectId to another, across every table that
 * keys rows by it.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 *
 * Two boot migrations rewrite objectIds: the space-strip ("M 16" → "M16") and
 * the catalog-alias fold ("C30" → "NGC7331"). Both used to hand-list the tables
 * to touch, and both missed `libraryFiles` entirely and the `layout` column of
 * `libraryObjects`. A renamed object therefore came back with its per-file rows
 * still pointing at the old id (so the read path found none) and its on-disk
 * layout forgotten (a nested object then read as empty — "No stacked image" on
 * every session). One helper that knows the full table set is the only way to
 * keep the two migrations, and any future rename path, honest.
 *
 * ── The two modes ──────────────────────────────────────────────────────────
 *
 *   rename  the destination id does NOT exist yet. Every row moves.
 *   merge   the destination id already exists. Rows move where they don't
 *           collide with one the destination already has; the colliding
 *           originals are dropped (the destination's copy wins).
 *
 * Both are expressed as `UPDATE OR IGNORE ... SET objectId` followed by
 * `DELETE ... WHERE objectId = <old>`, which is column-agnostic: it never needs
 * to enumerate a table's columns, so a schema change to any of these tables
 * cannot silently desync this helper. In rename mode nothing collides, so the
 * UPDATE moves everything and the DELETE is a no-op; in merge mode the UPDATE
 * skips the colliding rows and the DELETE clears them.
 *
 * ── Caller contract ────────────────────────────────────────────────────────
 *
 * `PRAGMA foreign_keys` is a no-op inside a transaction, and `librarySessions`
 * / `libraryDeletedSessions` have an FK onto `libraryObjects(objectId)` with no
 * ON UPDATE action. So the caller MUST disable foreign keys *outside* the
 * transaction and wrap the call in `db.transaction(...)`:
 *
 *   db.pragma('foreign_keys = OFF');
 *   db.transaction(() => { rekeyLibraryObject(old, canonical); })();
 *   db.pragma('foreign_keys = ON');
 */
import fs from 'fs';
import path from 'path';
import db from '../db.js';
import { joinNoteText } from '../notes.js';
import { getLibraryDir } from '../libraryPath.js';
import { writeObjectManifest, MANIFEST_NAME } from './libraryFiles.js';

/**
 * Every table that stores a per-object `objectId`, other than `libraryObjects`
 * itself (handled separately so its `fileCount` can be summed on a merge).
 *
 * Keep this list complete. A new table with an `objectId` column that is scoped
 * to a library object belongs here — leaving it out is exactly the bug this
 * module was written to stop. Catalog-metadata tables keyed by designation
 * (`catalogCache`, `catalogOverrides`) are intentionally included: after a fold
 * the metadata the user saw under the old id should follow it.
 */
export const OBJECT_ID_TABLES = [
  'librarySessions',
  'libraryDeletedSessions',
  'libraryDeletedFiles',
  'libraryFiles',
  // The kept measurements of deleted frames follow their object, or its nights would be judged without them.
  'frameMetricsDeleted',
  // The library index's per-folder modification times follow the object, so a quick pass can still skip them.
  'libraryDirScan',
  'captureInfo',
  'notes',
  'objectNotes',
  'wishlist',
  'favorites',
  'sessionProcessedImages',
  'processingRuns',
  'stackRuns',
  'imageEdits',
  'imageEditSources',
  'imageEditSnapshots',
  'projects',
  'plannedSessions',
  'objectIntegrationGoals',
  // Stored integration totals; their fingerprint names the folder and files, so a merge adds them up again.
  'objectIntegrationTotals',
  'sessionImportLog',
  'calibrationAttachments',
  'journalEntries',
  'projectArchives',
  'catalogCache',
  'catalogOverrides',
  // The ASIAIR capture log's events name the object they were shot for; a renamed or merged object keeps them.
  'asiairEvents',
] as const;

/** A book names its objects in a JSON array and its cover in its own column, which the table list above cannot reach. */
function rekeyBooks(fromId: string, toId: string): void {
  db.prepare('UPDATE books SET coverObjectId = ? WHERE coverObjectId = ?').run(toId, fromId);
  const save = db.prepare('UPDATE books SET objectIds = ? WHERE id = ?');
  for (const book of db.prepare<[], { id: string; objectIds: string }>('SELECT id, objectIds FROM books').all()) {
    let ids: unknown;
    try { ids = JSON.parse(book.objectIds); } catch { continue; }
    if (!Array.isArray(ids) || !ids.includes(fromId)) continue;
    // A merge can leave the target listed twice; keep its first place.
    save.run(JSON.stringify([...new Set(ids.map(id => (id === fromId ? toId : id)))]), book.id);
  }
  for (const column of ['objectImageIds', 'objectPictureIds'] as const) {
    const savePictures = db.prepare(`UPDATE books SET ${column} = ? WHERE id = ?`);
    for (const book of db.prepare<[], { id: string; raw: string }>(`SELECT id, ${column} AS raw FROM books`).all()) {
      let pictures: unknown;
      try { pictures = JSON.parse(book.raw); } catch { continue; }
      if (!pictures || typeof pictures !== 'object' || !(fromId in pictures)) continue;
      const { [fromId]: moved, ...rest } = pictures as Record<string, unknown>;
      // In a merge the target's own choice wins.
      savePictures.run(JSON.stringify(toId in rest ? rest : { ...rest, [toId]: moved }), book.id);
    }
  }
  const saveDesign = db.prepare('UPDATE books SET design = ? WHERE id = ?');
  for (const book of db.prepare<[], { id: string; design: string }>('SELECT id, design FROM books WHERE design IS NOT NULL').all()) {
    let design: { objects?: Record<string, unknown> } | null;
    try { design = JSON.parse(book.design); } catch { continue; }
    if (!design?.objects || typeof design.objects !== 'object' || !(fromId in design.objects)) continue;
    const { [fromId]: moved, ...rest } = design.objects;
    saveDesign.run(JSON.stringify({ ...design, objects: toId in rest ? rest : { ...rest, [toId]: moved } }), book.id);
  }
}

function rewriteManifest(objectId: string, folderName: string): void {
  try {
    const objDir = path.join(getLibraryDir(), folderName);
    if (!fs.existsSync(objDir)) return;
    const hasRows = db
      .prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM libraryFiles WHERE objectId = ?')
      .get(objectId);
    if ((hasRows?.n ?? 0) > 0) {
      // Rewrites `.nebulis-files.json` with the new id in its envelope, so a
      // later rebuildFromManifests() restores rows under the new id.
      writeObjectManifest(objectId, folderName);
    } else {
      // No rows to describe — drop a stale manifest rather than leave one
      // naming the old id.
      try { fs.rmSync(path.join(objDir, MANIFEST_NAME), { force: true }); } catch { /* best effort */ }
    }
  } catch {
    /* a manifest is a convenience, never the authority — see writeObjectManifest */
  }
}

/**
 * Move `fromId` → `toId` across `libraryObjects` and every table in
 * `OBJECT_ID_TABLES`. Chooses rename vs merge automatically from whether `toId`
 * already has a `libraryObjects` row. Preserving `folderName` for disk access
 * is the caller's job (both migrations already do it); it is only read here for
 * the manifest rewrite.
 *
 * Returns the mode taken, for logging. Pass `skipManifest` when a bulk manifest
 * pass will follow.
 */
export function rekeyLibraryObject(
  fromId: string,
  toId: string,
  opts: { skipManifest?: boolean } = {},
): 'rename' | 'merge' | 'noop' {
  if (fromId === toId) return 'noop';

  const folderRow = db
    .prepare<[string], { folderName: string }>('SELECT folderName FROM libraryObjects WHERE objectId = ?')
    .get(fromId);
  if (!folderRow) return 'noop'; // nothing to move

  // One transaction, with foreign keys checked at the end of it: calibrationAttachments points at libraryObjects, and a
  // rename moves the children before the parent row, which an immediate check would refuse.
  const destExists = db.transaction((): boolean => {
    db.pragma('defer_foreign_keys = ON');
    const destExists = !!db
      .prepare<[string], { objectId: string }>('SELECT objectId FROM libraryObjects WHERE objectId = ?')
      .get(toId);

    // Both objects have a note: the generic loop below would drop the source's
    // (UPDATE OR IGNORE hits the primary key), losing user text. Keep the target's
    // first and append the source's, then let the loop discard the source row.
    if (destExists) {
      const src = db.prepare<[string], { text: string }>('SELECT text FROM objectNotes WHERE objectId = ?').get(fromId);
      const dst = db.prepare<[string], { text: string }>('SELECT text FROM objectNotes WHERE objectId = ?').get(toId);
      if (src && dst) {
        db.prepare('UPDATE objectNotes SET text = ?, updatedAt = ? WHERE objectId = ?')
          .run(`${dst.text}\n\n${src.text}`, new Date().toISOString(), toId);
      }
    }

    // Per-night notes are unique on (objectId, date). Where both objects wrote a note for the same night the generic
    // loop would keep the target's and discard the source's; keep both texts instead.
    if (destExists) {
      const clashes = db.prepare<[string, string], { dstId: string; dstText: string; srcText: string }>(
        `SELECT d.id AS dstId, d.notes AS dstText, s.notes AS srcText
           FROM notes s JOIN notes d ON d.objectId = ? AND d.date = s.date
          WHERE s.objectId = ?`,
      ).all(toId, fromId);
      for (const c of clashes) {
        const joined = joinNoteText(c.dstText, c.srcText);
        if (joined !== c.dstText) db.prepare('UPDATE notes SET notes = ? WHERE id = ?').run(joined, c.dstId);
      }
    }

    for (const table of OBJECT_ID_TABLES) {
      db.prepare(`UPDATE OR IGNORE ${table} SET objectId = ? WHERE objectId = ?`).run(toId, fromId);
      db.prepare(`DELETE FROM ${table} WHERE objectId = ?`).run(fromId);
    }
    // Linked files the user moved to this object stay with it under its new id.
    db.prepare('UPDATE libraryFiles SET objectIdOverride = ? WHERE objectIdOverride = ?').run(toId, fromId);
    rekeyBooks(fromId, toId);

    if (destExists) {
      // Merge: fold the source's file count / recency into the destination, then
      // drop the source row.
      db.prepare(`
        UPDATE libraryObjects SET
          fileCount  = fileCount + COALESCE((SELECT fileCount FROM libraryObjects WHERE objectId = ?), 0),
          lastImport = MAX(lastImport, COALESCE((SELECT lastImport FROM libraryObjects WHERE objectId = ?), lastImport))
        WHERE objectId = ?
      `).run(fromId, fromId, toId);
      db.prepare('DELETE FROM libraryObjects WHERE objectId = ?').run(fromId);
    } else {
      // Rename: the whole row moves, carrying every column (layout,
      // primaryTelescopeId, galleryImageUserSet, enrichment*, …) with it.
      db.prepare('UPDATE libraryObjects SET objectId = ? WHERE objectId = ?').run(toId, fromId);
    }
    return destExists;
  })();

  // On a merge the destination keeps its own folder; on a rename the folder
  // name is preserved by the caller, so the source row's is still correct.
  const folderName = destExists
    ? db.prepare<[string], { folderName: string }>('SELECT folderName FROM libraryObjects WHERE objectId = ?').get(toId)?.folderName
    : folderRow.folderName;
  if (!opts.skipManifest && folderName) rewriteManifest(toId, folderName);

  return destExists ? 'merge' : 'rename';
}
