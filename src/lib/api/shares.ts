import { BASE, fetchJSON } from './client';

export const SHARE_BLOCKS = ['acquisition', 'gear', 'about', 'sky', 'processing'] as const;
export type ShareBlock = (typeof SHARE_BLOCKS)[number];
export type ShareImageSize = 'screen' | 'full';

/** Mirrors the owner's view of a share in server/routes/shares.ts. */
export interface ShareLink {
  id: string;
  /** One processed image, or an album (a gallery with a page per image). */
  kind: 'image' | 'album';
  objectId: string;
  processedImageId: string;
  albumId: string | null;
  /** Album shares: the images the gallery shows. */
  imageCount?: number;
  blocks: ShareBlock[];
  imageSize: ShareImageSize;
  /** The page's title as chosen; empty for the image's own title. */
  title: string;
  note: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  views: number;
  lastViewedAt: string | null;
  /** `/s/<token>`, or null when the token cannot be unsealed. */
  path: string | null;
  status: 'active' | 'revoked' | 'expired' | 'missing';
  objectName: string;
  imageTitle: string | null;
  thumbUrl: string | null;
}

export interface CreateShareInput {
  /** The processed image to share, or `albumId` for an album. */
  processedImageId?: string;
  albumId?: string;
  blocks: ShareBlock[];
  imageSize: ShareImageSize;
  title?: string;
  note?: string;
  expiresInDays?: number | null;
}

export const listShares = () => fetchJSON<ShareLink[]>('/shares');
export const createShare = (input: CreateShareInput) =>
  fetchJSON<ShareLink>('/shares', { method: 'POST', body: JSON.stringify(input) });
export const revokeShare = (id: string) => fetchJSON<ShareLink>(`/shares/${encodeURIComponent(id)}/revoke`, { method: 'POST' });
export const deleteShare = (id: string) => fetchJSON<{ deleted: boolean }>(`/shares/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** The static page as a zip, written in `lang`. A plain link: the session cookie goes with it. */
export const shareExportUrl = (id: string, lang: string) =>
  `${BASE}/shares/${encodeURIComponent(id)}/export?lang=${encodeURIComponent(lang.split('-')[0])}`;

/** The full public link of a share, on this server's own address. */
export const shareUrl = (path: string) => `${window.location.origin}${path}`;
