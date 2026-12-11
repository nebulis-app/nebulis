import { authHeaders, BASE, errorMessage, fetchJSON } from './client';

/** Mirrors server/lib/blog: a post, with what the library knows for it. */
export type BlogPostKind = 'picture' | 'night' | 'note';
export type BlogPostStatus = 'draft' | 'published';
export const BLOG_FACTS = ['object', 'nights', 'integration', 'rig', 'moon', 'weather'] as const;
export type BlogFact = (typeof BLOG_FACTS)[number];

export interface BlogFacts {
  object: { id: string; name: string; catalogId: string | null; type: string | null; constellation: string | null } | null;
  nights: string[];
  integration: { rows: { filter: string | null; filterGear?: string | null; frames: number; exposureSec: number }[]; frames: number; exposureSec: number } | null;
  rig: { telescope: string; model: string | null; optics: string | null; focalLengthMm: number | null; camera?: string | null; filterWheel?: string | null; mount?: string | null }[] | null;
  moon: { night: string; illumination: number; phase: string }[];
  weather: { night: string; temperature: number | null; cloudCover: number | null; humidity: number | null; windSpeed: number | null }[];
  shot: { objectId: string; name: string; frames: number; exposureSec: number }[];
}

export interface BlogPost {
  id: string;
  kind: BlogPostKind;
  title: string;
  slug: string;
  body: string;
  status: BlogPostStatus;
  publishedAt: string | null;
  firstPublishedAt: string | null;
  processedImageId: string | null;
  objectId: string | null;
  night: string | null;
  hiddenFacts: BlogFact[];
  tags: string[];
  autoTagsOff: string[];
  /** The blog links the picture at full size. */
  fullSize: boolean;
  createdAt: string;
  updatedAt: string;
  facts: BlogFacts;
  autoTags: string[];
  allTags: string[];
  picture: { id: string; title: string | null; objectName: string | null; thumbUrl: string | null; previewUrl: string | null } | null;
}

export interface BlogPostInput {
  kind?: BlogPostKind;
  title?: string;
  slug?: string;
  body?: string;
  status?: BlogPostStatus;
  publishedAt?: string | null;
  processedImageId?: string | null;
  objectId?: string | null;
  night?: string | null;
  hiddenFacts?: BlogFact[];
  tags?: string[];
  autoTagsOff?: string[];
  fullSize?: boolean;
}

export const listBlogPosts = () => fetchJSON<BlogPost[]>('/blog/posts');
export const getBlogPost = (id: string) => fetchJSON<BlogPost>(`/blog/posts/${encodeURIComponent(id)}`);
export const createBlogPost = (input: BlogPostInput & { kind: BlogPostKind; title: string }) =>
  fetchJSON<BlogPost>('/blog/posts', { method: 'POST', body: JSON.stringify(input) });
export const updateBlogPost = (id: string, input: BlogPostInput) =>
  fetchJSON<BlogPost>(`/blog/posts/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) });
export const deleteBlogPost = (id: string) => fetchJSON<{ deleted: boolean }>(`/blog/posts/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const listBlogTags = () => fetchJSON<{ tag: string; count: number }[]>('/blog/tags');

export const BLOG_LANGS = ['en', 'fr', 'de', 'nl', 'es'] as const;
export type BlogLang = (typeof BLOG_LANGS)[number];

/** Mirrors server/lib/blog/settings.ts. */
export interface BlogSettings {
  title: string;
  subtitle: string;
  /** The copyright holder; empty: the blog's name. */
  author: string;
  accent: string;
  about: string;
  lang: BlogLang;
  publicUrl: string;
  hasAvatar: boolean;
}

export interface BlogBuild { files: number; written: number; removed: number; posts: number; missingPictures: string[] }

export const getBlogSettings = () => fetchJSON<BlogSettings>('/blog/settings');
export const updateBlogSettings = (input: Partial<Omit<BlogSettings, 'hasAvatar'>>) =>
  fetchJSON<BlogSettings>('/blog/settings', { method: 'PATCH', body: JSON.stringify(input) });
export const removeBlogAvatar = () => fetchJSON<BlogSettings>('/blog/settings/avatar', { method: 'DELETE' });
export const buildBlog = (full = false) => fetchJSON<BlogBuild>('/blog/build', { method: 'POST', body: JSON.stringify({ full }) });

export async function uploadBlogAvatar(file: File): Promise<BlogSettings> {
  const form = new FormData();
  form.append('file', file, file.name);
  // fetchJSON forces a JSON content type, which would break the multipart boundary.
  const res = await fetch(`${BASE}/blog/settings/avatar`, { method: 'POST', headers: authHeaders(), body: form });
  const body: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errorMessage(body, res.statusText));
  const data = (body as { data?: BlogSettings }).data;
  if (!data) throw new Error('Upload response had no settings');
  return data;
}

/** Plain links: the session cookie goes with them. The preview ends with a slash, since its pages link relatively. */
export const blogPreviewUrl = () => `${BASE}/blog/preview/`;
export const blogZipUrl = () => `${BASE}/blog/site.zip`;

/** Mirrors server/lib/blog/privacy.ts. */
export type FindingKind = 'site-position' | 'coordinates' | 'site-name' | 'address' | 'device' | 'path' | 'file-name' | 'email' | 'metadata';

export interface BlogFinding {
  id: string;
  kind: FindingKind;
  match: string;
  context: string;
  files: string[];
  posts: { id: string; slug: string; title: string }[];
  accepted: boolean;
}

export interface BlogCheck { findings: BlogFinding[]; blocking: number; files: number }

export const checkBlog = () => fetchJSON<BlogCheck>('/blog/check');
export const acceptBlogFindings = (ids: string[], accepted: boolean) =>
  fetchJSON<BlogCheck>('/blog/check/accepted', { method: 'POST', body: JSON.stringify({ ids, accepted }) });

/** Mirrors server/lib/blog/publish/targets.ts. */
export type BlogTargetKind = 'github' | 'netlify';

export interface BlogTarget {
  id: string;
  kind: BlogTargetKind;
  name: string;
  config: { owner?: string; repo?: string; branch?: string; siteId?: string };
  hasToken: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BlogPublishPlan {
  added: string[];
  updated: string[];
  removed: string[];
  unchanged: number;
  bytes: number;
  files: number;
  posts: { added: string[]; updated: string[]; removed: string[] };
}

export type PublishErrorCode = 'token' | 'rights' | 'not-found' | 'quota' | 'empty-repo' | 'conflict' | 'network' | 'host' | 'timeout' | 'privacy' | 'busy';

export interface BlogPublish {
  id: string;
  targetId: string;
  kind: 'publish' | 'republish';
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  summary: Partial<BlogPublishPlan> & { restoredFrom?: string };
  error: string | null;
  errorCode: PublishErrorCode | null;
  remoteRef: string | null;
  url: string | null;
}

export const listBlogTargets = () => fetchJSON<BlogTarget[]>('/blog/targets');
export const createBlogTarget = (input: { kind: BlogTargetKind; name: string; config: BlogTarget['config']; token: string }) =>
  fetchJSON<BlogTarget>('/blog/targets', { method: 'POST', body: JSON.stringify(input) });
export const updateBlogTarget = (id: string, input: { name?: string; config?: BlogTarget['config']; token?: string }) =>
  fetchJSON<BlogTarget>(`/blog/targets/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) });
export const deleteBlogTarget = (id: string) => fetchJSON<{ deleted: boolean }>(`/blog/targets/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const planBlogPublish = (id: string) => fetchJSON<BlogPublishPlan>(`/blog/targets/${encodeURIComponent(id)}/plan`, { method: 'POST' });
export const publishBlog = (id: string) => fetchJSON<BlogPublish>(`/blog/targets/${encodeURIComponent(id)}/publish`, { method: 'POST' });
export const listBlogPublishes = (id: string) => fetchJSON<BlogPublish[]>(`/blog/targets/${encodeURIComponent(id)}/publishes`);
export const republishBlog = (publishId: string) => fetchJSON<BlogPublish>(`/blog/publishes/${encodeURIComponent(publishId)}/republish`, { method: 'POST' });
