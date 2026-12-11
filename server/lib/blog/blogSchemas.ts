import { z } from 'zod';
import { emptyable } from '../schemaEmpty.js';
import { BLOG_FACTS } from './facts.js';
import { BLOG_LIMITS, BLOG_POST_KINDS, BLOG_POST_STATUSES } from './posts.js';
import { BLOG_LANGS } from './settings.js';

const tag = z.string().max(BLOG_LIMITS.tag);

/** Body of POST /blog/posts; PATCH /blog/posts/:id takes the same fields, each optional. */
export const BlogPostBodySchema = z.object({
  kind: z.enum(BLOG_POST_KINDS),
  title: z.string().min(1).max(BLOG_LIMITS.title),
  /** Made from the title when absent; fixed once the post has been published. */
  slug: emptyable(z.string().max(BLOG_LIMITS.slug)),
  /** Markdown. A night post started without one gets the night's logbook. */
  body: emptyable(z.string().max(BLOG_LIMITS.body)),
  status: emptyable(z.enum(BLOG_POST_STATUSES)),
  /** The date the post shows (ISO); the first publish sets it when absent. */
  publishedAt: z.string().max(40).nullable().optional(),
  processedImageId: z.string().max(200).nullable().optional(),
  objectId: z.string().max(200).nullable().optional(),
  night: z.string().max(10).nullable().optional(),
  hiddenFacts: emptyable(z.array(z.enum(BLOG_FACTS)).max(BLOG_FACTS.length)),
  tags: emptyable(z.array(tag).max(BLOG_LIMITS.tags)),
  autoTagsOff: emptyable(z.array(tag).max(100)),
  /** Link the picture at full size on the blog. */
  fullSize: emptyable(z.boolean()),
});

/** Body of PATCH /blog/settings. */
export const BlogSettingsSchema = z.object({
  title: emptyable(z.string().max(120)),
  subtitle: emptyable(z.string().max(200)),
  /** The copyright holder; empty: the blog's name. */
  author: emptyable(z.string().max(120)),
  accent: emptyable(z.string().regex(/^#[0-9a-fA-F]{6}$/)),
  about: emptyable(z.string().max(20_000)),
  lang: emptyable(z.enum(BLOG_LANGS)),
  /** https://…/ where the blog is published; empty to forget it. */
  publicUrl: emptyable(z.string().max(500)),
}).strict();
/** Every field optional; kind and title, required to create, may also come null: unchanged. */
export const BlogPostPatchSchema = BlogPostBodySchema.extend({
  kind: emptyable(z.enum(BLOG_POST_KINDS)),
  title: emptyable(z.string().min(1).max(BLOG_LIMITS.title)),
}).partial();

/** Body of POST /blog/check/accepted. */
export const BlogAcceptFindingsSchema = z.object({
  ids: z.array(z.string().regex(/^[0-9a-f]{16}$/)).min(1).max(500),
  accepted: z.boolean(),
}).strict();

const NAME_PART = /^[A-Za-z0-9_.-]{1,100}$/;
/** A branch name Git and GitHub both take: no "..", no leading or trailing slash. */
const BRANCH = /^(?!\/)(?!.*\.\.)(?!.*\/$)[A-Za-z0-9._/-]{1,100}$/;

const TargetConfigSchema = z.object({
  owner: emptyable(z.string().regex(NAME_PART)),
  repo: emptyable(z.string().regex(NAME_PART)),
  branch: emptyable(z.string().regex(BRANCH)),
  siteId: emptyable(z.string().regex(NAME_PART)),
}).strict();

/** Body of POST /blog/targets. A GitHub target needs owner and repo, a Netlify one its site id. */
export const BlogTargetCreateSchema = z.object({
  kind: z.enum(['github', 'netlify']),
  name: z.string().trim().min(1).max(80),
  config: TargetConfigSchema,
  token: z.string().trim().min(1).max(500),
}).strict().refine(
  b => (b.kind === 'github' ? !!b.config.owner && !!b.config.repo : !!b.config.siteId),
  { message: 'A GitHub target needs its owner and repository; a Netlify target its site id' },
);

/** Body of PATCH /blog/targets/{id}. `token`: a new one, or empty to remove it. */
export const BlogTargetPatchSchema = z.object({
  name: emptyable(z.string().trim().min(1).max(80)),
  config: emptyable(TargetConfigSchema),
  token: emptyable(z.string().trim().max(500)),
}).strict();
