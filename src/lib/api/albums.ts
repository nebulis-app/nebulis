import { fetchJSON } from './client';

export const ALBUM_BLOG = ['off', 'listed', 'unlisted'] as const;
export type AlbumBlog = (typeof ALBUM_BLOG)[number];

/** Mirrors server/routes/albums.ts: an album with what the editor shows of each image. */
export interface Album {
  id: string;
  title: string;
  description: string;
  coverImageId: string | null;
  imageIds: string[];
  /** Blog post ids, in the series' order. */
  postIds: string[];
  /** On the blog, the album is a series: off, listed, or unlisted (only at u/<blogKey>/). */
  blog: AlbumBlog;
  slug: string | null;
  blogKey: string;
  createdAt: string;
  updatedAt: string;
  posts: { id: string; title: string; kind: 'picture' | 'night' | 'note'; status: 'draft' | 'published' }[];
  images: { id: string; missing: boolean; title: string | null; objectId: string | null; objectName: string | null; thumbUrl: string | null }[];
}

export interface AlbumInput {
  title?: string;
  description?: string;
  coverImageId?: string | null;
  imageIds?: string[];
  postIds?: string[];
  blog?: AlbumBlog;
}

export const listAlbums = () => fetchJSON<Album[]>('/albums');
export const createAlbum = (input: AlbumInput & { title: string }) => fetchJSON<Album>('/albums', { method: 'POST', body: JSON.stringify(input) });
export const updateAlbum = (id: string, input: AlbumInput) =>
  fetchJSON<Album>(`/albums/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) });
export const deleteAlbum = (id: string) => fetchJSON<{ deleted: boolean }>(`/albums/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const addToAlbum = (id: string, processedImageId: string) =>
  fetchJSON<Album>(`/albums/${encodeURIComponent(id)}/images`, { method: 'POST', body: JSON.stringify({ processedImageId }) });
