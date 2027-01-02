/**
 * Library import: a manual observation (an object and a night the user adds by hand, optionally
 * with one picture). Split out of import.ts; behavior unchanged.
 */
import { existingSpelling } from './importObjectId.js';
import fs from 'fs';
import path from 'path';
import { resolveCanonicalId, applyCatalogPreference } from '../catalogAliases.js';
import { getByName as getCatalogEntryByName } from '../dsoCatalog.js';
import { findCatalogEntryByExactName } from '../../data/catalog.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { localParts } from '../timezone.js';
import { parseFilename, normalizeObjectId, isRealFile, sessionNightFor, clampToNightSafeTime } from '../telescopeFiles.js';
import { stmts, ensureLibraryDir, loadSettings, resolveCatalogMeta } from './objects.js';
import { layoutForImport, canonicalSessionFolder, setObjectLayout, listObjectFiles } from './libraryLayout.js';
import { runPostImport } from './postImport.js';
import { safeObjectDir } from './importPaths.js';

/** Extensions createManualObservation will write to disk. Mirrors the
 *  fileFilter on the /manual-observations multer route, but enforced again
 *  here since this function is the actual write boundary and must not trust
 *  a route-level check to always stay in sync. */
const MANUAL_OBSERVATION_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png']);

/** The page that sent the save is about an object that has been deleted since it was opened. */
export class ObjectDeletedError extends Error {
  readonly code = 'OBJECT_DELETED';
  constructor() {
    super('This object was deleted, so nothing was saved. Restore it, or add the observation from the Library.');
  }
}

export function createManualObservation(
  objectName: string,
  date: string,        // YYYY-MM-DD
  imageBuffer: Buffer | null,
  imageExt: string | null,  // 'jpg', 'png', etc. (without dot)
  telescopeId: string | null = null,
  /** The object the caller's page is about. Without it, saving to a deleted object brings it back. */
  existingObjectId?: string,
): { objectId: string; date: string } {
  const trimmedName = objectName.trim();
  const safeName = normalizeObjectId(trimmedName.replace(/[/\\<>:"|?*]/g, ''));
  if (!safeName) throw new Error('The object name is empty or contains only characters that cannot be used in a folder. Use letters, digits, spaces, or dashes.');

  // Resolve to canonical catalog ID when the user typed a common name instead
  // of selecting from the dropdown (e.g. "CALIFORNIA NEBULA" → "NGC1499").
  const byName = getCatalogEntryByName(trimmedName) ?? findCatalogEntryByExactName(trimmedName);
  const objectId = existingSpelling(byName
    ? resolveCanonicalId(byName.id)
    : resolveCanonicalId(safeName));
  // Use the resolved ID as the on-disk folder name so the observation lands in
  // the right place when a catalog match was found. Reuse an already-existing
  // object's stored folder name (don't rename it out from under it); only a
  // brand-new object gets the catalog-preference treatment.
  const existingRow = stmts.getObject.get(objectId);
  if (existingObjectId && (existingRow?.deleted || stmts.getObject.get(existingObjectId)?.deleted)) {
    throw new ObjectDeletedError();
  }
  const preferCaldwell = loadSettings().preferredCatalog === 'caldwell';
  const folderName = existingRow?.folderName || applyCatalogPreference(objectId, preferCaldwell);

  const dateMatch = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dateMatch) throw new Error('The date is not in the expected YYYY-MM-DD format. Pick a date from the date picker and try again.');

  // Every other import path resolves its destination through safeObjectDir,
  // which rejects a folder name that escapes LIBRARY_DIR (e.g. "..", or a
  // catalog alias that somehow round-tripped to one). This function used to
  // path.join the raw folderName directly, so objectName: ".." wrote the
  // uploaded image straight into DATA_DIR next to the database and secrets.
  const objDir = safeObjectDir(folderName);
  if (!objDir) throw new Error(`Cannot create an observation for "${objectName}": the resolved folder name is unsafe.`);

  // A brand-new object is nested like every other new object; one that already
  // exists keeps its shape. Writing this file at the object root of a new object
  // would register it as flat, and the "your library needs a one-time update"
  // prompt would then fire on a library that has never been in the old layout.
  const layout = layoutForImport(objectId, !!existingRow && !existingRow.deleted);

  ensureLibraryDir();
  if (!fs.existsSync(objDir)) {
    fs.mkdirSync(objDir, { recursive: true });
  }

  // Save image with timestamp-based filename so parseFilename detects the date.
  // The user picked `date` explicitly (it's not derived from a real capture
  // time), so the embedded time-of-day must be clamped into the rollover-safe
  // zone — otherwise entering this at, say, 2am would embed an early hour next
  // to the chosen date and sessionNightFor would roll it back a day on read.
  if (imageBuffer && imageExt) {
    const ext = imageExt.replace(/^\./, '').toLowerCase();
    if (!MANUAL_OBSERVATION_IMAGE_EXTENSIONS.has(ext)) {
      throw new Error(`Unsupported image type "${imageExt}". Use JPG or PNG.`);
    }
    const now = localParts(new Date(), activeSiteTimeZone());
    const rawHms = `${String(now.hour).padStart(2, '0')}${
      String(now.minute).padStart(2, '0')}${
      String(now.second).padStart(2, '0')}`;
    const ts = `${dateMatch[1]}${dateMatch[2]}${dateMatch[3]}-${clampToNightSafeTime(rawHms)}`;
    const filename = `${objectId}_${ts}.${ext}`;
    let writeDir = objDir;
    if (layout === 'nested') {
      writeDir = path.join(objDir, canonicalSessionFolder(date, clampToNightSafeTime(rawHms)));
      fs.mkdirSync(writeDir, { recursive: true });
    }
    fs.writeFileSync(path.join(writeDir, filename), imageBuffer);
  }

  // Update library DB: ensure object + date are tracked. Existing session rows are kept (only dates
  // that no longer exist are removed), so every prior night keeps its telescope, site and weather.
  const existingSessions = stmts.getSessions.all(objectId).filter(r => r.date !== 'unknown');
  const telescopeIdByDate = new Map(existingSessions.map(r => [r.date, r.telescopeId]));
  const sessionSet = new Set<string>();
  for (const r of existingSessions) sessionSet.add(r.date);
  sessionSet.add(date);

  let fileCount = 0;
  try {
    const allLocal = listObjectFiles(objDir, layout).filter(e => {
      const night = sessionNightFor(parseFilename(e.fileName));
      if (night) sessionSet.add(night);
      return isRealFile(e.fileName);
    });
    fileCount = allLocal.length;
  } catch {
    fileCount = imageBuffer ? 1 : 0;
  }

  const now = new Date().toISOString();
  const cat = resolveCatalogMeta(objectId);
  stmts.upsertObject.run(objectId, folderName, fileCount, now, 0, null,
    cat.catalogId, cat.objectName, cat.objectType, cat.constellation,
    cat.description, cat.magnitude, cat.ra, cat.dec, cat.distanceLy);
  // After the upsert: setObjectLayout is an UPDATE and needs the row to exist.
  if (layout === 'nested') setObjectLayout(objectId, layout);
  // Keep the rows that stay: clearing them forgot every night's site, optics, weather and coordinates.
  for (const row of stmts.getSessions.all(objectId)) {
    if (!sessionSet.has(row.date)) stmts.removeSession.run(objectId, row.date);
  }
  for (const d of sessionSet) {
    const stampId = (d === date ? telescopeId : null) ?? telescopeIdByDate.get(d) ?? null;
    if (stampId) stmts.addSessionStamped.run(objectId, d, stampId);
    else stmts.addSession.run(objectId, d);
  }

  void runPostImport({
    reason: 'manual-observation',
    touched: [objectId],
    withNewFiles: imageBuffer && imageExt ? [objectId] : [],
  });

  return { objectId, date };
}
