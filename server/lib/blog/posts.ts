/**
 * Blog posts (fork epic #60): what the user writes about a picture, a night, or anything else, kept as a draft until
 * published. One blog per installation. The static site (generator.ts) is built from the published posts only.
 *
 * - A **picture** post is about one processed image; a **night** post about a date (and maybe one object of it), its
 *   body started from the night's logbook; a **note** is free text with an optional picture.
 * - The **slug** comes from the title and can be edited until the first publish; from then on the post's address stays.
 * - **Tags** are the user's own plus automatic ones (object, type, constellation, rig), each of which can be switched off.
 */
import { randomUUID } from 'crypto';
import { removePostFromAlbums } from '../share/albums.js';
import db from '../db.js';
import { getProcessedImageRecord } from '../library/processed.js';
import { stmts as objectStmts } from '../library/objects.js';
import { listEntries } from '../journal.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { timeZoneOrLocal } from '../timezone.js';
import { BLOG_FACTS, autoTags, factsFor, uniqueTags, type BlogFact, type FactSource, type PostFacts } from './facts.js';

export const BLOG_POST_KINDS = ['picture', 'night', 'note'] as const;
export type BlogPostKind = (typeof BLOG_POST_KINDS)[number];
export const BLOG_POST_STATUSES = ['draft', 'published'] as const;
export type BlogPostStatus = (typeof BLOG_POST_STATUSES)[number];

export const BLOG_LIMITS = { title: 200, slug: 80, body: 100_000, tags: 30, tag: 40 } as const;

export interface BlogPost {
  id: string;
  kind: BlogPostKind;
  title: string;
  slug: string;
  /** Markdown. */
  body: string;
  status: BlogPostStatus;
  /** The date the post shows (ISO); set at the first publish, editable. Null for a draft never published. */
  publishedAt: string | null;
  /** When it was first published: from then on the slug is fixed. */
  firstPublishedAt: string | null;
  processedImageId: string | null;
  objectId: string | null;
  night: string | null;
  hiddenFacts: BlogFact[];
  /** The user's own tags. */
  tags: string[];
  /** Automatic tags switched off. */
  autoTagsOff: string[];
  /** The blog links the picture at full size (capped at 8192 px), not only the page-sized one. */
  fullSize: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A post with what the library knows for it, as the editor and the list show it. */
export interface BlogPostView extends BlogPost {
  facts: PostFacts;
  /** Every automatic tag, switched off or not. */
  autoTags: string[];
  /** The tags the post carries: its own, then the automatic ones still on. */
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

export class BlogError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'INVALID', message: string) { super(message); }
}

interface PostRow {
  id: string; kind: string; title: string; slug: string; body: string; status: string;
  publishedAt: string | null; firstPublishedAt: string | null;
  processedImageId: string | null; objectId: string | null; night: string | null;
  hiddenFactsJson: string; tagsJson: string; autoTagsOffJson: string; fullSize: number;
  createdAt: string; updatedAt: string;
}

const stmts = {
  all: db.prepare<[], PostRow>('SELECT * FROM blogPosts'),
  one: db.prepare<[string], PostRow>('SELECT * FROM blogPosts WHERE id = ?'),
  bySlug: db.prepare<[string], { id: string }>('SELECT id FROM blogPosts WHERE slug = ?'),
  insert: db.prepare(`INSERT INTO blogPosts (id, kind, title, slug, body, status, publishedAt, firstPublishedAt, processedImageId,
    objectId, night, hiddenFactsJson, tagsJson, autoTagsOffJson, fullSize, createdAt, updatedAt)
    VALUES (@id, @kind, @title, @slug, @body, @status, @publishedAt, @firstPublishedAt, @processedImageId, @objectId, @night,
    @hiddenFactsJson, @tagsJson, @autoTagsOffJson, @fullSize, @createdAt, @updatedAt)`),
  update: db.prepare(`UPDATE blogPosts SET kind = @kind, title = @title, slug = @slug, body = @body, status = @status,
    publishedAt = @publishedAt, firstPublishedAt = @firstPublishedAt, processedImageId = @processedImageId, objectId = @objectId,
    night = @night, hiddenFactsJson = @hiddenFactsJson, tagsJson = @tagsJson, autoTagsOffJson = @autoTagsOffJson,
    fullSize = @fullSize, updatedAt = @updatedAt WHERE id = @id`),
  remove: db.prepare('DELETE FROM blogPosts WHERE id = ?'),
};

function parseList(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}

const isKind = (v: string): v is BlogPostKind => BLOG_POST_KINDS.some(k => k === v);
const isFact = (v: string): v is BlogFact => BLOG_FACTS.some(f => f === v);

function toPost(r: PostRow): BlogPost {
  return {
    id: r.id,
    kind: isKind(r.kind) ? r.kind : 'note',
    title: r.title,
    slug: r.slug,
    body: r.body,
    status: r.status === 'published' ? 'published' : 'draft',
    publishedAt: r.publishedAt,
    firstPublishedAt: r.firstPublishedAt,
    processedImageId: r.processedImageId,
    objectId: r.objectId,
    night: r.night,
    hiddenFacts: parseList(r.hiddenFactsJson).filter(isFact),
    tags: parseList(r.tagsJson),
    autoTagsOff: parseList(r.autoTagsOffJson),
    fullSize: r.fullSize === 1,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/** A URL path segment from a title: lower case, accents dropped, words joined by dashes. */
export function slugify(title: string): string {
  const s = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, BLOG_LIMITS.slug)
    .replace(/-+$/g, '');
  return s || 'post';
}

/** The slug, or the first of slug-2, slug-3… that no other post has. */
function freeSlug(base: string, selfId: string | null): string {
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base.slice(0, BLOG_LIMITS.slug - String(n).length - 1)}-${n}`;
    const taken = stmts.bySlug.get(candidate);
    if (!taken || taken.id === selfId) return candidate;
  }
}

const NIGHT_RE = /^\d{4}-\d{2}-\d{2}$/;

function cleanTitle(title: string | undefined): string {
  const v = (title ?? '').replace(/\s+/g, ' ').trim().slice(0, BLOG_LIMITS.title);
  if (!v) throw new BlogError('INVALID', 'A post needs a title');
  return v;
}

function cleanDate(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw new BlogError('INVALID', 'The publication date is not a date');
  return new Date(t).toISOString();
}

/** A post's links to the library, checked: a picture needs its image, a night its date. */
function cleanLinks(kind: BlogPostKind, links: { processedImageId: string | null; objectId: string | null; night: string | null }) {
  const { processedImageId, objectId, night } = links;
  if (processedImageId && !getProcessedImageRecord(processedImageId)) throw new BlogError('INVALID', 'No such processed image');
  if (objectId && !objectStmts.getObject.get(objectId)) throw new BlogError('INVALID', 'No such object');
  if (night && !NIGHT_RE.test(night)) throw new BlogError('INVALID', 'A night is a date, yyyy-MM-dd');
  if (kind === 'picture' && !processedImageId) throw new BlogError('INVALID', 'A picture post needs a processed image');
  if (kind === 'night' && !night) throw new BlogError('INVALID', 'A night post needs its night');
  return {
    processedImageId: kind === 'night' || kind === 'picture' || kind === 'note' ? processedImageId : null,
    objectId: kind === 'night' ? objectId : null,
    night: kind === 'night' ? night : null,
  };
}

/** The start of a night post: the night's logbook, one line per entry, in the order things happened. */
export function logbookMarkdown(night: string, objectId: string | null): string {
  const site = activeSiteTimeZone();
  const time = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: timeZoneOrLocal(site), hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  const lines = listEntries({ night })
    .filter(e => !objectId || !e.objectId || e.objectId === objectId)
    .filter(e => e.title.trim() || e.body.trim())
    .map(e => {
      const when = e.at ?? e.createdAt;
      // An entry the app wrote itself (an ASIAIR problem read from its logs) keeps its title: its body only repeats
      // where it came from and when.
      const written = !(e as { source?: string | null }).source;
      const text = [e.title.trim(), written ? e.body.trim() : ''].filter(Boolean).join(': ').replace(/\s*\n\s*/g, ' ');
      return `- **${time(when)}** ${text}`;
    });
  return lines.join('\n');
}

export function listPosts(): BlogPost[] {
  return stmts.all.all().map(toPost);
}

export function getPost(id: string): BlogPost | null {
  const r = stmts.one.get(id);
  return r ? toPost(r) : null;
}

function sourceOf(post: Pick<BlogPost, 'kind' | 'processedImageId' | 'objectId' | 'night'>): FactSource {
  return { kind: post.kind, processedImageId: post.processedImageId, objectId: post.objectId, night: post.night };
}

/** A post with its facts, automatic tags and picture, as the API returns it. */
export function viewPost(post: BlogPost): BlogPostView {
  const facts = factsFor(sourceOf(post));
  const auto = autoTags(facts, sourceOf(post));
  const off = new Set(post.autoTagsOff.map(t => t.toLowerCase()));
  const record = post.processedImageId ? getProcessedImageRecord(post.processedImageId) : null;
  const object = record ? objectStmts.getObject.get(record.objectId) : null;
  return {
    ...post,
    facts,
    autoTags: auto,
    allTags: uniqueTags([...post.tags, ...auto.filter(t => !off.has(t.toLowerCase()))]),
    picture: record ? {
      id: record.id,
      title: record.title || null,
      objectName: object?.objectName || object?.catalogId || record.objectId,
      thumbUrl: record.thumbUrl ?? record.previewUrl ?? record.url,
      previewUrl: record.previewUrl ?? record.url,
    } : null,
  };
}

/** Drafts first (last edited first), then published posts, newest first. */
export function sortPosts<T extends Pick<BlogPost, 'status' | 'publishedAt' | 'updatedAt'>>(posts: T[]): T[] {
  return [...posts].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'draft' ? -1 : 1;
    const ka = a.status === 'draft' ? a.updatedAt : a.publishedAt ?? a.updatedAt;
    const kb = b.status === 'draft' ? b.updatedAt : b.publishedAt ?? b.updatedAt;
    return kb.localeCompare(ka);
  });
}

function row(post: BlogPost) {
  return {
    ...post,
    hiddenFactsJson: JSON.stringify(post.hiddenFacts),
    tagsJson: JSON.stringify(post.tags),
    autoTagsOffJson: JSON.stringify(post.autoTagsOff),
    fullSize: post.fullSize ? 1 : 0,
  };
}

/** Status and dates after a change of status: the first publish sets the date shown and fixes the slug. */
function publication(status: BlogPostStatus, before: Pick<BlogPost, 'publishedAt' | 'firstPublishedAt'>, wantedDate: string | null | undefined, now: Date) {
  let publishedAt = wantedDate !== undefined ? cleanDate(wantedDate) : before.publishedAt;
  let firstPublishedAt = before.firstPublishedAt;
  if (status === 'published') {
    publishedAt ??= now.toISOString();
    firstPublishedAt ??= now.toISOString();
  }
  return { publishedAt, firstPublishedAt };
}

export function createPost(input: BlogPostInput, now = new Date()): BlogPost {
  const kind = input.kind ?? 'note';
  const title = cleanTitle(input.title);
  const links = cleanLinks(kind, {
    processedImageId: input.processedImageId ?? null,
    objectId: input.objectId ?? null,
    night: input.night ?? null,
  });
  const status = input.status ?? 'draft';
  const body = input.body !== undefined
    ? input.body.slice(0, BLOG_LIMITS.body)
    : kind === 'night' && links.night ? logbookMarkdown(links.night, links.objectId) : '';
  const stamp = now.toISOString();
  const post: BlogPost = {
    id: randomUUID(),
    kind,
    title,
    slug: freeSlug(input.slug ? slugify(input.slug) : slugify(title), null),
    body,
    status,
    ...publication(status, { publishedAt: null, firstPublishedAt: null }, input.publishedAt, now),
    ...links,
    hiddenFacts: [...new Set(input.hiddenFacts ?? [])],
    tags: uniqueTags(input.tags ?? []).slice(0, BLOG_LIMITS.tags),
    autoTagsOff: uniqueTags(input.autoTagsOff ?? []),
    fullSize: input.fullSize ?? false,
    createdAt: stamp,
    updatedAt: stamp,
  };
  stmts.insert.run(row(post));
  return getPost(post.id)!;
}

/** Change what is given. Once a post has been published its slug stays: asking for another one is refused. */
export function updatePost(id: string, input: BlogPostInput, now = new Date()): BlogPost {
  const post = getPost(id);
  if (!post) throw new BlogError('NOT_FOUND', 'No such post');
  const kind = input.kind ?? post.kind;
  const links = cleanLinks(kind, {
    processedImageId: input.processedImageId !== undefined ? input.processedImageId : post.processedImageId,
    objectId: input.objectId !== undefined ? input.objectId : post.objectId,
    night: input.night !== undefined ? input.night : post.night,
  });
  let slug = post.slug;
  if (input.slug !== undefined && slugify(input.slug) !== post.slug) {
    if (post.firstPublishedAt) throw new BlogError('INVALID', 'The address of a published post does not change');
    slug = freeSlug(slugify(input.slug), id);
  }
  const status = input.status ?? post.status;
  const next: BlogPost = {
    ...post,
    kind,
    title: input.title !== undefined ? cleanTitle(input.title) : post.title,
    slug,
    body: input.body !== undefined ? input.body.slice(0, BLOG_LIMITS.body) : post.body,
    status,
    ...publication(status, post, input.publishedAt, now),
    ...links,
    hiddenFacts: input.hiddenFacts !== undefined ? [...new Set(input.hiddenFacts)] : post.hiddenFacts,
    tags: input.tags !== undefined ? uniqueTags(input.tags).slice(0, BLOG_LIMITS.tags) : post.tags,
    autoTagsOff: input.autoTagsOff !== undefined ? uniqueTags(input.autoTagsOff) : post.autoTagsOff,
    fullSize: input.fullSize ?? post.fullSize,
    updatedAt: now.toISOString(),
  };
  stmts.update.run(row(next));
  return getPost(id)!;
}

export function deletePost(id: string): boolean {
  return db.transaction(() => {
    removePostFromAlbums(id);
    return stmts.remove.run(id).changes > 0;
  })();
}
