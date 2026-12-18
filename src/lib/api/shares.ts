import { BASE, fetchJSON } from './client';

export interface SharedAlbumImage {
  id: string;
  objectId: string;
  title: string;
  url: string;
  thumbUrl: string | null;
  previewUrl: string | null;
  uploadedAt: string;
  kind?: 'processed' | 'stacked';
  date?: string | null;
  /** Library path of the file, and the name of the object it shows. */
  path: string;
  objectName: string;
}

/** What a smart album holds. Every rule must hold. */
export interface AlbumRules {
  type: 'any' | 'galaxies' | 'nebulae' | 'clusters' | 'other';
  year: number | null;
  catalog: 'any' | 'messier' | 'caldwell' | 'ngc' | 'ic' | 'sharpless';
  favorites: boolean;
  processed: boolean;
  bestPerObject: boolean;
}

export interface Album {
  id: string;
  /** Set on a smart album, whose pictures are worked out by the server. Absent from older servers. */
  rules?: AlbumRules | null;
  title: string;
  description: string;
  coverImageId: string | null;
  createdAt: number;
  updatedAt: number;
  imageIds: string[];
  images?: SharedAlbumImage[];
}

export interface AlbumSummary {
  id: string;
  rules?: AlbumRules | null;
  title: string;
  description: string;
  coverImageId: string | null;
  createdAt: number;
  updatedAt: number;
  imageCount: number;
  coverUrl?: string | null;
}

export type ShareLanguage = 'en' | 'de' | 'es' | 'fr' | 'nl';

export interface ShareLinkView {
  id: string;
  albumId: string;
  url: string;
  /** Unexpired, but the published page is gone, so the address is a 404. Absent from older servers. */
  pageMissing?: boolean;
  /** The album would now publish something else than this page shows. Absent from older servers. */
  changed?: boolean;
  createdBy: string | null;
  createdAt: number;
  publishedAt: number | null;
  expiresAt: number;
  deletedAt: number | null;
  views: number;
  countViews: boolean;
  fullSize: boolean;
  lang: ShareLanguage;
}

export interface ShareSettingsView {
  /** False when the server was started with sharing removed. */
  available: boolean;
  enabled: boolean;
  /** The name visitors use; '' when not set. */
  publicUrl: string;
  /** That name shows share pages and nothing else. */
  shareOnly: boolean;
}

export interface PublicAddressCheck {
  sharePages: boolean;
  appReachable: boolean;
}

const json = (body: unknown, method = 'POST'): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const listAlbums = () => fetchJSON<AlbumSummary[]>(`/albums`);
export const getAlbum = (id: string) => fetchJSON<Album>(`/albums/${encodeURIComponent(id)}`);
type AlbumBody = { title?: string; description?: string; imageIds?: string[]; coverImageId?: string | null; rules?: AlbumRules };
export const createAlbum = (body: AlbumBody) => fetchJSON<Album>(`/albums`, json(body));
export const previewSmartAlbum = (rules: AlbumRules) => fetchJSON<{ count: number }>(`/albums/smart-preview`, json({ rules }));
export const createAlbumFromObject = (objectId: string) =>
  fetchJSON<{ album: Album; leftOut: number }>(`/albums/from-object`, json({ objectId }));
export const updateAlbum = (id: string, body: AlbumBody) =>
  fetchJSON<Album>(`/albums/${encodeURIComponent(id)}`, json(body, 'PATCH'));
/** A plain link: the browser's session cookie signs the download in. */
export const albumDownloadUrl = (id: string) => `${BASE}/albums/${encodeURIComponent(id)}/download`;
export const deleteAlbum = (id: string) => fetchJSON<{ deleted: boolean }>(`/albums/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const listShares = () => fetchJSON<ShareLinkView[]>(`/shares`);
export const publishAlbum = (body: {
  albumId: string;
  lifetimeDays: 7 | 30 | 90;
  countViews?: boolean;
  fullSize?: boolean;
  lang?: ShareLanguage;
}) => fetchJSON<ShareLinkView>(`/shares`, json(body));
export const updateShare = (id: string, lifetimeDays?: 7 | 30 | 90) =>
  fetchJSON<ShareLinkView>(`/shares/${encodeURIComponent(id)}/update`, json({ lifetimeDays }));
export const deleteShare = (id: string) => fetchJSON<{ deleted: boolean }>(`/shares/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const getShareSettings = () => fetchJSON<ShareSettingsView>(`/shares/settings`);
export const testShareAddress = () => fetchJSON<PublicAddressCheck>(`/shares/settings/test`, { method: 'POST' });
export const saveShareSettings = (body: { enabled?: boolean; publicUrl?: string; shareOnly?: boolean }) =>
  fetchJSON<ShareSettingsView>(`/shares/settings`, json(body, 'PUT'));
