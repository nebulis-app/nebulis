/**
 * Publish, update and revoke a share link. Every picture is prepared and the
 * page data chosen here, then written to the share folder (files.ts). Nothing
 * leaves the machine until someone opens the link.
 */
import { randomBytes } from 'crypto';
import { decrypt, encrypt } from '../crypto/secretBox.js';
import { removeShare, writeShare } from './files.js';
import { ShareAlbumManifestSchema, type ShareAlbumManifest, type ShareImageManifest } from './manifest.js';
import { albumTotalSeconds, shareImageManifest } from './pageData.js';
import { renderShareImage, type RenderedShareImage } from './render.js';
import { SHARE_MAX_IMAGES, type ShareCreateInput, type ShareLanguage } from './schemas.js';
import {
  ShareError,
  createShareLink,
  deleteShareLink,
  getAlbum,
  getShareLink,
  updateShareLink,
  type Album,
  type ShareLink,
} from './store.js';

const DAY_MS = 86_400_000;
/** Keeps a whole album light enough to open over a home upload link. */
const PREVIEW_ALBUM_BYTES = 11_500_000;

/** The pictures a link shows: an album can hold more than a page does. */
const publishedIds = (album: Album) => album.imageIds.slice(0, SHARE_MAX_IMAGES);

async function renderAlbum(album: Album, fullSize: boolean): Promise<RenderedShareImage[]> {
  const ids = publishedIds(album);
  if (ids.length === 0) throw new ShareError('INVALID', 'An album needs at least one picture');
  const budget = Math.floor(PREVIEW_ALBUM_BYTES / ids.length);
  return Promise.all(ids.map(id => renderShareImage(id, { fullSize, budget })));
}

async function manifestFor(album: Album, images: RenderedShareImage[], opts: { lifetimeDays: 7 | 30 | 90; countViews: boolean; fullSize: boolean; lang: ShareLanguage }): Promise<ShareAlbumManifest> {
  const cover = album.coverImageId ? Math.max(0, publishedIds(album).indexOf(album.coverImageId)) : 0;
  const entries: ShareImageManifest[] = [];
  for (const image of images) entries.push(await shareImageManifest(image.picture));
  return ShareAlbumManifestSchema.parse({
    title: album.title || 'Nebulis album',
    description: album.description,
    cover: Math.max(0, cover),
    lifetimeDays: opts.lifetimeDays,
    lang: opts.lang,
    countViews: opts.countViews,
    fullSize: opts.fullSize,
    totalIntegrationSeconds: albumTotalSeconds(
      images.map((image, index) => ({ ...image.picture, seconds: entries[index].integrationSeconds })),
      picture => picture.seconds,
    ),
    images: entries,
  });
}

export async function publishSharedAlbum(input: ShareCreateInput): Promise<ShareLink> {
  const album = getAlbum(input.albumId);
  if (!album) throw new ShareError('NOT_FOUND', 'Album not found');

  const fullSize = !!input.fullSize;
  const countViews = !!input.countViews;
  const images = await renderAlbum(album, fullSize);
  const manifest = await manifestFor(album, images, { lifetimeDays: input.lifetimeDays, countViews, fullSize, lang: input.lang });

  const token = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + input.lifetimeDays * DAY_MS;
  const link = createShareLink({ albumId: album.id, imageIds: publishedIds(album), token: encrypt(token), expiresAt, countViews, fullSize, lang: input.lang });
  try {
    await writeShare(token, { linkId: link.id, expiresAt, manifest }, images);
  } catch (err) {
    deleteShareLink(link.id);
    throw err;
  }
  return link;
}

export async function updateSharedAlbum(shareId: string, lifetimeDays?: 7 | 30 | 90): Promise<ShareLink | null> {
  const link = getShareLink(shareId);
  if (!link) return null;
  const album = getAlbum(link.albumId);
  if (!album) throw new ShareError('NOT_FOUND', 'Album not found');

  const days = lifetimeDays ?? lifetimeDaysFrom(link.expiresAt, link.publishedAt);
  const images = await renderAlbum(album, link.fullSize);
  const manifest = await manifestFor(album, images, { lifetimeDays: days, countViews: link.countViews, fullSize: link.fullSize, lang: link.lang });
  const expiresAt = Date.now() + days * DAY_MS;
  const token = decrypt(link.token);
  // Revoked while the pictures were being prepared: do not put it back.
  if (!getShareLink(shareId)) return null;
  await writeShare(token, { linkId: link.id, expiresAt, manifest }, images);
  const updated = updateShareLink(shareId, { expiresAt, publishedAt: Date.now(), deletedAt: null, imageIds: publishedIds(album) });
  if (!updated) await removeShare(token);
  return updated;
}

/** Whether the album would publish something else than this link shows. */
export function shareHasChanges(link: ShareLink, album: Album | null): boolean {
  if (!album) return false;
  if ((link.publishedAt ?? 0) < album.updatedAt) return true;
  // A smart album's pictures change without the album being touched.
  return album.rules !== null && link.imageIds !== null && JSON.stringify(link.imageIds) !== JSON.stringify(publishedIds(album));
}

export async function revokeSharedAlbum(shareId: string): Promise<boolean> {
  const link = getShareLink(shareId);
  if (!link) return false;
  const deleted = deleteShareLink(shareId);
  await removeShare(decrypt(link.token));
  return deleted;
}

/** Reconstruct the lifetime choice from what the link was published with. */
function lifetimeDaysFrom(expiresAt: number, publishedAt: number | null): 7 | 30 | 90 {
  const days = Math.round((expiresAt - (publishedAt ?? Date.now())) / DAY_MS);
  return days <= 7 ? 7 : days <= 30 ? 30 : 90;
}
