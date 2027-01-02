import { describe, it, expect } from 'vitest';
import { execSync } from 'child_process';

/**
 * Every `getLibraryDir()` call site is classified in
 * the private linked-library call-site audit (Step 3 of
 * the linked-library plan) into one of: reads a raw relPath
 * (must go through the resolver), mutates/deletes bytes by relPath or object
 * folder (must refuse a linked row), stores a relPath as a DB pointer (must
 * validate through the resolver but stay allowed for a linked row), or
 * whole-tree/managed-only (structurally can't reach a linked file).
 *
 * That audit is necessarily manual — a human (or an agent, reading real code)
 * has to actually open each file and understand what it does with the path.
 * This test doesn't replace that: it only proves the audit hasn't silently
 * gone stale. If someone adds a new `getLibraryDir()` call after this test was
 * written, the count below stops matching and this fails, which is the
 * prompt to open the audit doc and add a row for it — not evidence that
 * anything is unsafe by itself.
 */
// 74 at Step 3's completion; 69 after Step 4 fixed six of the flagged sites
// (one of which was replaced by two new rows — see call-sites.md's "Updated
// during Step 4 implementation" note for the accounting). 75 after libraryRenest.ts
// was restored for the flat-layout upgrade prompt (six sites, one audit row).
// 77 after the drag-to-promote route (`POST .../processed-images/from-file`)
// added one new site, classified bucket D in call-sites.md.
// 80 after the stale-record scan (`analyze.ts`, two sites) and the sub-frame
// usage/purge pass (`cleanup.ts`, one site), all bucket D.
// 82 after the archive learned to hold everything in the library folder: `archiveSelect.ts` sweeps the other
// top-level folders (one site) and `archiveLocalCopy.ts` resolves them (one site), both bucket D. The two docblock
// references already in `archiveSelect.ts` only moved lines.
// 83 after the missing-processed-images scan (`analyze.ts`, one site), bucket D.
// 85 after the duplicate-session cleanup (`duplicateSessions.ts`) and the import's held-in-another-folder skip
// (`import.ts`), one site each, both bucket D.
// 83 after the 2026-10-07 dead-code sweep deleted `listObjectFilesByFolder` (libraryLayout.ts) and
// `isFullyRecorded` (libraryRenest.ts), one site each.
// 85 after the integration-per-filter breakdown (`library/integration.ts`) and the plan-vs-actual matcher
// (`planOutcome.ts`), one site each, both bucket D: they only read file headers of subs already listed by the library.
// 84 after `GET /telescope/files` moved onto `resolveLibraryFile` and stopped calling it directly (one site fewer).
// 85 after reclassifyObject started moving a merged object's files into the destination folder (`objects.ts`), bucket D.
// 86 after the duplicate scan learned to confirm candidates against the files (`duplicateSessions.ts`, one more site).
// 87 after the image editor's "Save as new version" target (`editedVariant.ts`), bucket D.
// 88 after the library index reconciler (`libraryIndex.ts`), bucket D: read-only listing of managed folders, skips linked rows.
// 87 after the storage sizes moved to the database and the walk in `routes/storage.ts` was removed.
// 86 after the sub-frames download (`routes/library.ts`) began asking the database whether an object exists, so it
// no longer looks for managed folders (one site fewer).
// 87 after chunked uploads check the free space where an upload will land (`chunkedUploads.ts`), bucket D: the managed
// library root, read for its free space only.
// 89 after the stored integration totals (`library/integration.ts`: `containedObjectDir` and the night totals'
// relPaths, two sites, e02c00fa), bucket D: read-only, the managed object folder and header reads. The 87 above was
// written after these two had landed and missed them.
// 90 after the emptied mosaic panel folder cleanup (`nebulisMosaicAdopt.ts`), bucket D.
// 88 after the gallery upload and `editedVariant.ts` moved onto `resolveContainedObjectDir` (two sites fewer).
// 89 after stacking checks that the library's drive has room for the result (`stacking/stackJobs.ts`), bucket D: free space only.
// 90 after the processing tools refuse a program path inside Nebulis's own folders (`imageEdit/tools.ts`), bucket D:
// the path is only compared with, never read or written.
// 91 after the calendar's file reading moved into its own function (`library/observations.ts` `readObjectNights`), bucket D: the
// same read-only listing of the managed object folder as before, next to the caller's own use of the root.
// 90 after `library/integration.ts` stopped listing an object's folder a second way for the per-night totals.
// 89 after plan outcomes read the night record instead of listing the folder themselves (`planOutcome.ts`).
// 87 after the reports read the night record instead of listing the folder themselves (`routes/reports.ts`).
// 86 after the per-night totals (`library/integration.ts`) were read from the night record instead of the folder.
// 88 after Library health looks for damaged files (`library/damagedFiles.ts`) and for folders no object uses
// (`library/unknownFolders.ts`), one site each, both bucket D: they read managed files and the library's top level only.
// 91 after deletes go to a trash folder in the library (`library/libraryTrash.ts`, two sites), bucket D: only the managed
// root's own trash folder. `library/damagedFiles.ts` gained one more in its trash step, bucket D.
const EXPECTED_CALL_SITE_COUNT = 91;

describe('getLibraryDir() call-site audit stays current', () => {
  it('the raw call-site count matches the call-site audit', () => {
    // Same command used to build the audit doc: every literal `getLibraryDir()`
    // occurrence under server/ (comments included — the doc has explicit
    // "comment" rows for those, so the count includes them too), excluding
    // build output and the definition itself.
    const output = execSync(
      `grep -rn "getLibraryDir()" server --include="*.ts" | grep -v "/dist/" | grep -v "^server/lib/libraryPath.ts" | wc -l`,
      { cwd: process.cwd(), encoding: 'utf-8' },
    );
    const count = parseInt(output.trim(), 10);
    expect(count).toBe(EXPECTED_CALL_SITE_COUNT);
  });
});
