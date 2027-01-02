/**
 * The user's own picture of each object, for pages about their work (the Retrospective). It only chooses what such a
 * page shows: the object's picture in the Library is set elsewhere and never changes here.
 *
 * The order is the catalog wall's (`pickWallCandidate`), and the telescope's stack is the deepest one, as in albums.
 */
import fs from 'fs';
import db from './db.js';
import { pickWallCandidate } from './catalogWall.js';
import { isDwarfThumbnailPreviewName } from './library/dwarfRestack.js';
import { resolveLibraryFile } from './library/fileResolver.js';
import { getGalleryImageRow } from './library/gallery.js';
import { isDwarfInternalArtifact } from './library/importFilter.js';
import { getFolderName, LIBRARY_API_BASE } from './library/objects.js';
import { isRenderableProcessedName, processedGridUrl, processedViewUrl } from './library/processed.js';
import { bestStack } from './share/pictures.js';
import { takeTurns } from './takeTurns.js';

export interface OwnPicture {
  /** For a tile in a grid. */
  url: string;
  /** For a large tile. */
  previewUrl: string;
}

const GRID_PX = 640;
const LARGE_PX = 1600;

const stmts = {
  processed: db.prepare<[string], { filename: string; originalName: string; uploadedAt: string; source: string }>(
    'SELECT filename, originalName, uploadedAt, source FROM sessionProcessedImages WHERE objectId = ?',
  ),
  stacks: db.prepare<[string], { name: string; path: string }>(
    `SELECT fileName AS name, relPath AS path FROM libraryFiles
      WHERE objectId = ? AND role = 'stacked' AND missingSince IS NULL
        AND (sourceId IS NULL OR sourceId IN (SELECT id FROM librarySources WHERE enabled = 1))`,
  ),
};

const isSentinel = (cover: string) => cover.startsWith('catalog-source:') || cover.startsWith('builtin:');

async function exists(relPath: string): Promise<boolean> {
  const file = resolveLibraryFile(relPath);
  return !!file && fs.promises.access(file.abs).then(() => true, () => false);
}

const thumbnail = (objectId: string, px: number) => `${LIBRARY_API_BASE}/objects/${encodeURIComponent(objectId)}/thumbnail?w=${px}&h=${px}`;
const resized = (relPath: string, px: number) => `${LIBRARY_API_BASE}/file/thumbnail?w=${px}&h=${px}&path=${encodeURIComponent(relPath)}`;

async function ownPicture(objectId: string): Promise<OwnPicture | null> {
  const { galleryImage, userSet } = getGalleryImageRow(objectId);
  // A cover can outlive its file, so it is the one that is looked for on disk.
  const cover = galleryImage && !isSentinel(galleryImage) && isRenderableProcessedName(galleryImage)
    && !/(^|\/)(sky_|gallery_)/.test(galleryImage) && await exists(galleryImage) ? galleryImage : null;
  // The object's own thumbnail carries the crop chosen with the cover.
  if (cover && userSet) return { url: thumbnail(objectId, GRID_PX), previewUrl: thumbnail(objectId, LARGE_PX) };

  const folder = getFolderName(objectId);
  const processed = stmts.processed.all(objectId).flatMap(r => {
    if (isDwarfThumbnailPreviewName(r.originalName) || isDwarfInternalArtifact(r.originalName)) return [];
    const url = processedGridUrl(folder, r.filename, r.uploadedAt);
    const previewUrl = processedViewUrl(folder, r.filename, r.uploadedAt);
    return url && previewUrl ? [{ path: r.filename, uploadedAt: r.uploadedAt, source: r.source, url, previewUrl }] : [];
  });
  const stacks = stmts.stacks.all(objectId)
    .filter(s => isRenderableProcessedName(s.name) && !/_thn\.[a-z]+$/i.test(s.name) && !isDwarfInternalArtifact(s.name));
  const picked = pickWallCandidate({ featured: null, processed, telescope: stacks.length > 0 ? bestStack(stacks, null).path : cover });
  if (!picked) return null;
  const made = picked.kind === 'processed' ? processed.find(p => p.path === picked.path) : null;
  return made
    ? { url: made.url, previewUrl: made.previewUrl }
    : { url: resized(picked.path, GRID_PX), previewUrl: resized(picked.path, LARGE_PX) };
}

/** By object id. An object that is not in the map has no picture of the user's own, only a catalog photo. */
export async function ownPictures(objectIds: string[]): Promise<Map<string, OwnPicture>> {
  const turn = takeTurns();
  const out = new Map<string, OwnPicture>();
  for (const id of objectIds) {
    const picture = await ownPicture(id);
    if (picture) out.set(id, picture);
    await turn();
  }
  return out;
}
