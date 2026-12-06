import { z } from 'zod';
import { BLOG_FACTS } from './facts.js';
import { BLOG_LIMITS, BLOG_POST_KINDS, BLOG_POST_STATUSES } from './posts.js';
import { BLOG_LANGS } from './settings.js';

const tag = z.string().max(BLOG_LIMITS.tag);

/** Body of POST /blog/posts; PATCH /blog/posts/:id takes the same fields, each optional. */
export const BlogPostBodySchema = z.object({
  kind: z.enum(BLOG_POST_KINDS),
  title: z.string().min(1).max(BLOG_LIMITS.title),
  /** Made from the title when absent; fixed once the post has been published. */
  slug: z.string().max(BLOG_LIMITS.slug).optional(),
  /** Markdown. A night post started without one gets the night's logbook. */
  body: z.string().max(BLOG_LIMITS.body).optional(),
  status: z.enum(BLOG_POST_STATUSES).optional(),
  /** The date the post shows (ISO); the first publish sets it when absent. */
  publishedAt: z.string().max(40).nullable().optional(),
  processedImageId: z.string().max(200).nullable().optional(),
  objectId: z.string().max(200).nullable().optional(),
  night: z.string().max(10).nullable().optional(),
  hiddenFacts: z.array(z.enum(BLOG_FACTS)).max(BLOG_FACTS.length).optional(),
  tags: z.array(tag).max(BLOG_LIMITS.tags).optional(),
  autoTagsOff: z.array(tag).max(100).optional(),
  /** Link the picture at full size on the blog. */
  fullSize: z.boolean().optional(),
});

/** Body of PATCH /blog/settings. */
export const BlogSettingsSchema = z.object({
  title: z.string().max(120).optional(),
  subtitle: z.string().max(200).optional(),
  /** The copyright holder; empty: the blog's name. */
  author: z.string().max(120).optional(),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  about: z.string().max(20_000).optional(),
  lang: z.enum(BLOG_LANGS).optional(),
  /** https://…/ where the blog is published; empty to forget it. */
  publicUrl: z.string().max(500).optional(),
}).strict();
export const BlogPostPatchSchema = BlogPostBodySchema.partial();

/** Body of POST /blog/check/accepted. */
export const BlogAcceptFindingsSchema = z.object({
  ids: z.array(z.string().regex(/^[0-9a-f]{16}$/)).min(1).max(500),
  accepted: z.boolean(),
}).strict();

const NAME_PART = /^[A-Za-z0-9_.-]{1,100}$/;
/** A branch name Git and GitHub both take: no "..", no leading or trailing slash. */
const BRANCH = /^(?!\/)(?!.*\.\.)(?!.*\/$)[A-Za-z0-9._/-]{1,100}$/;

const TargetConfigSchema = z.object({
  owner: z.string().regex(NAME_PART).optional(),
  repo: z.string().regex(NAME_PART).optional(),
  branch: z.string().regex(BRANCH).optional(),
  siteId: z.string().regex(NAME_PART).optional(),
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
  name: z.string().trim().min(1).max(80).optional(),
  config: TargetConfigSchema.optional(),
  token: z.string().trim().max(500).optional(),
}).strict();
