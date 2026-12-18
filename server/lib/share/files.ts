/**
 * What a share link serves: the prepared JPEGs and the page data, one folder
 * per link under the data folder, named by the token's hash. The public
 * listener reads only from here, never from the library.
 */
import { createHash, randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { DATA_DIR } from '../paths.js';
import { ShareAlbumManifestSchema, type ShareAlbumManifest } from './manifest.js';
import type { RenderedShareImage } from './render.js';

export interface PublishedShare {
  linkId: string;
  expiresAt: number;
  manifest: ShareAlbumManifest;
}

const root = () => path.join(DATA_DIR, 'shares');

export function shareDir(token: string): string {
  return path.join(root(), createHash('sha256').update(token).digest('hex'));
}

/** Written beside the live folder and swapped in, so a failure leaves the old page up. */
export async function writeShare(token: string, share: PublishedShare, images: RenderedShareImage[]): Promise<void> {
  const target = shareDir(token);
  const staging = `${target}.${randomUUID()}.tmp`;
  await fs.promises.mkdir(staging, { recursive: true });
  try {
    for (const [index, image] of images.entries()) {
      const dir = path.join(staging, String(index + 1));
      await fs.promises.mkdir(dir);
      await fs.promises.writeFile(path.join(dir, 'image.jpg'), image.display);
      await fs.promises.writeFile(path.join(dir, 'thumb.jpg'), image.thumb);
      await fs.promises.writeFile(path.join(dir, 'card.jpg'), image.card);
      if (image.full) await fs.promises.writeFile(path.join(dir, 'full.jpg'), image.full);
    }
    await fs.promises.writeFile(path.join(staging, 'share.json'), JSON.stringify(share));
    await fs.promises.rm(target, { recursive: true, force: true });
    await fs.promises.rename(staging, target);
  } finally {
    await fs.promises.rm(staging, { recursive: true, force: true });
  }
}

/** Null for an unknown, unreadable or expired link. */
export async function readShare(token: string, now = Date.now()): Promise<PublishedShare | null> {
  try {
    const raw = JSON.parse(await fs.promises.readFile(path.join(shareDir(token), 'share.json'), 'utf8')) as PublishedShare;
    if (!(raw.expiresAt > now)) return null;
    return { ...raw, manifest: ShareAlbumManifestSchema.parse(raw.manifest) };
  } catch {
    return null;
  }
}

export async function removeShare(token: string): Promise<void> {
  await fs.promises.rm(shareDir(token), { recursive: true, force: true });
}

/** Deletes the folders of expired links, and any half-written one. */
export async function sweepExpiredShares(now = Date.now()): Promise<void> {
  const names = await fs.promises.readdir(root()).catch(() => [] as string[]);
  for (const name of names) {
    const dir = path.join(root(), name);
    try {
      if (!name.endsWith('.tmp')) {
        const share = JSON.parse(await fs.promises.readFile(path.join(dir, 'share.json'), 'utf8')) as PublishedShare;
        if (share.expiresAt > now) continue;
      } else if (now - (await fs.promises.stat(dir)).mtimeMs < 3_600_000) {
        continue; // a publish may still be writing it
      }
      await fs.promises.rm(dir, { recursive: true, force: true });
    } catch (err) {
      console.warn(`[share] could not sweep ${name}:`, err);
    }
  }
}
