/**
 * The blog (admin only), mounted at `/blog` on the API: posts, drafts and tags. See server/lib/blog/posts.ts.
 * The blog is built as a static site (lib/blog/build.ts) and published elsewhere; nothing here is public, the preview
 * included.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import archiver from 'archiver';
import fs from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { requireAdmin } from '../middleware/auth.js';
import { getAcceptedFindings, getBlogSettings, removeBlogAvatar, setAcceptedFindings, setBlogAvatar, updateBlogSettings } from '../lib/blog/settings.js';
import { buildSite, builtFiles, SITE_DIR } from '../lib/blog/build.js';
import { BlogError, createPost, deletePost, getPost, listPosts, sortPosts, updatePost, viewPost, BLOG_POST_KINDS, type BlogPostKind } from '../lib/blog/posts.js';
import { BlogAcceptFindingsSchema, BlogTargetCreateSchema, BlogTargetPatchSchema, BlogPostBodySchema, BlogPostPatchSchema, BlogSettingsSchema } from '../lib/blog/blogSchemas.js';
import { checkSite } from '../lib/blog/privacy.js';
import { createTarget, deleteTarget, getTarget, listTargets, updateTarget } from '../lib/blog/publish/targets.js';
import { getPublish, listPublishes, planPublish, startPublish, startRepublish } from '../lib/blog/publish/publish.js';
import { PublishError } from '../lib/blog/publish/common.js';

export const blogRouter = Router();
const router = blogRouter;

function fail(res: Response, err: unknown): void {
  if (err instanceof BlogError) {
    res.apiError(err.code === 'NOT_FOUND' ? 404 : 422, err.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'VALIDATION_ERROR', err.message);
    return;
  }
  throw err;
}

const isKind = (v: unknown): v is BlogPostKind => typeof v === 'string' && BLOG_POST_KINDS.some(k => k === v);

/** Drafts first, then published posts, newest first. `q` searches the title, body and tags; `kind` and `tag` filter. */
router.get('/posts', requireAdmin, (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const kind = isKind(req.query.kind) ? req.query.kind : null;
  const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().toLowerCase() : '';
  const posts = listPosts()
    .filter(p => !kind || p.kind === kind)
    .map(viewPost)
    .filter(p => !tag || p.allTags.some(t => t.toLowerCase() === tag))
    .filter(p => !q || [p.title, p.body, ...p.allTags].some(s => s.toLowerCase().includes(q)));
  res.apiSuccess(sortPosts(posts));
});

/** Every tag in use, with how many posts carry it. */
router.get('/tags', requireAdmin, (_req: Request, res: Response) => {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const p of listPosts().map(viewPost)) {
    for (const t of p.allTags) {
      const k = t.toLowerCase();
      const c = counts.get(k) ?? { tag: t, count: 0 };
      c.count += 1;
      counts.set(k, c);
    }
  }
  res.apiSuccess([...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)));
});

router.post('/posts', requireAdmin, (req: Request, res: Response) => {
  const parsed = BlogPostBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid post'); return; }
  try { res.status(201); res.apiSuccess(viewPost(createPost(parsed.data))); } catch (err) { fail(res, err); }
});

router.get('/posts/:id', requireAdmin, (req: Request, res: Response) => {
  const post = getPost(String(req.params.id));
  if (!post) { res.apiError(404, 'NOT_FOUND', 'No such post'); return; }
  res.apiSuccess(viewPost(post));
});

router.patch('/posts/:id', requireAdmin, (req: Request, res: Response) => {
  const parsed = BlogPostPatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid post'); return; }
  try { res.apiSuccess(viewPost(updatePost(String(req.params.id), parsed.data))); } catch (err) { fail(res, err); }
});

router.delete('/posts/:id', requireAdmin, (req: Request, res: Response) => {
  if (!deletePost(String(req.params.id))) { res.apiError(404, 'NOT_FOUND', 'No such post'); return; }
  res.apiSuccess({ deleted: true });
});

// ─── Settings ───────────────────────────────────────────────────────────────

router.get('/settings', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(getBlogSettings());
});

router.patch('/settings', requireAdmin, (req: Request, res: Response) => {
  const parsed = BlogSettingsSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid settings'); return; }
  res.apiSuccess(updateBlogSettings(parsed.data));
});

const AVATAR_BYTES = 10 * 1024 * 1024;
const avatarUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, _file, cb) => cb(null, `nebulis_blogavatar_${randomUUID()}`),
  }),
  limits: { fileSize: AVATAR_BYTES, files: 1 },
});

/** multipart: one picture in "file". Re-encoded square, 256 px, no metadata. */
router.post('/settings/avatar', requireAdmin, (req: Request, res: Response, next: NextFunction) => {
  avatarUpload.single('file')(req, res, (err: unknown) => {
    if (err) {
      const tooBig = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE';
      res.apiError(tooBig ? 413 : 400, tooBig ? 'FILE_TOO_LARGE' : 'UPLOAD_FAILED', tooBig ? 'Pictures can be up to 10 MB' : 'The upload could not be read');
      return;
    }
    next();
  });
}, async (req: Request, res: Response) => {
  const file = req.file;
  if (!file) { res.apiError(400, 'VALIDATION_ERROR', 'No picture was sent'); return; }
  try {
    await setBlogAvatar(file.path);
    res.apiSuccess(getBlogSettings());
  } catch {
    res.apiError(422, 'VALIDATION_ERROR', 'This picture could not be read');
  } finally {
    fs.rmSync(file.path, { force: true });
  }
});

router.delete('/settings/avatar', requireAdmin, (_req: Request, res: Response) => {
  removeBlogAvatar();
  res.apiSuccess(getBlogSettings());
});

// ─── The built site ─────────────────────────────────────────────────────────

/** Builds the site from the published posts. `full: true` rewrites every file. */
router.post('/build', requireAdmin, async (req: Request, res: Response) => {
  const full = (req.body as { full?: unknown } | undefined)?.full === true;
  res.apiSuccess(await buildSite({ full }));
});

/** The site as a zip, built first so it is never stale. A plain link: the session cookie goes with it. */
router.get('/site.zip', requireAdmin, async (_req: Request, res: Response) => {
  await buildSite();
  // Nothing goes out while the privacy check has findings left.
  const check = await checkSite();
  if (check.blocking > 0) {
    res.apiError(409, 'PRIVACY_CHECK', `${check.blocking} privacy finding(s) to fix or accept on the Blog page first`);
    return;
  }
  const dir = SITE_DIR();
  res.attachment('blog.zip');
  const zip = archiver('zip', { zlib: { level: 6 } });
  zip.on('error', () => { res.destroy(); });
  zip.pipe(res);
  for (const rel of builtFiles()) zip.file(path.join(dir, rel), { name: rel, date: new Date(0) });
  await zip.finalize();
});

/** The 404 page with its root links (`href="/…"` or the public address) turned relative to a page `depth` folders deep. */
export function previewNotFound(html: string, depth: number): string {
  const base = /<link rel="stylesheet" href="([^"]*)style\.css">/.exec(html)?.[1];
  if (base === undefined) return html;
  const up = '../'.repeat(depth) || './';
  return html.split(`href="${base}`).join(`href="${up}`).split(`src="${base}`).join(`src="${up}`);
}

/** The privacy check of the built site: what looks private, with the posts it comes from. */
router.get('/check', requireAdmin, async (_req: Request, res: Response) => {
  res.apiSuccess(await checkSite());
});

/** Accept findings (`accepted: true`) or take the acceptance back. Answers the check again. */
router.post('/check/accepted', requireAdmin, async (req: Request, res: Response) => {
  const parsed = BlogAcceptFindingsSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'); return; }
  const now = new Set(getAcceptedFindings());
  for (const id of parsed.data.ids) {
    if (parsed.data.accepted) now.add(id);
    else now.delete(id);
  }
  setAcceptedFindings([...now]);
  res.apiSuccess(await checkSite());
});

// ─── Publishing ─────────────────────────────────────────────────────────────

/** A PublishError as an answer: the host's refusal is not the server's failure. */
function publishFailed(res: Response, err: unknown): void {
  if (err instanceof PublishError) {
    const status = err.code === 'privacy' || err.code === 'busy' || err.code === 'conflict' ? 409 : 502;
    res.status(status).json({ ok: false, data: null, error: { code: 'PUBLISH_FAILED', reason: err.code, message: err.message } });
    return;
  }
  throw err;
}

/** Where the blog is published. Tokens are never sent back: `hasToken` says whether there is one. */
router.get('/targets', requireAdmin, (_req: Request, res: Response) => {
  res.apiSuccess(listTargets());
});

router.post('/targets', requireAdmin, (req: Request, res: Response) => {
  const parsed = BlogTargetCreateSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid target'); return; }
  res.status(201);
  res.apiSuccess(createTarget(parsed.data));
});

router.patch('/targets/:id', requireAdmin, (req: Request, res: Response) => {
  const parsed = BlogTargetPatchSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.apiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid target'); return; }
  const target = updateTarget(String(req.params.id), parsed.data);
  if (!target) { res.apiError(404, 'NOT_FOUND', 'No such target'); return; }
  res.apiSuccess(target);
});

/** Deletes the target, its token and its history. The published site stays where it is. */
router.delete('/targets/:id', requireAdmin, (req: Request, res: Response) => {
  if (!deleteTarget(String(req.params.id))) { res.apiError(404, 'NOT_FOUND', 'No such target'); return; }
  res.apiSuccess({ deleted: true });
});

/** Builds the site and says what a publish to this target would change. Changes nothing on the host. */
router.post('/targets/:id/plan', requireAdmin, async (req: Request, res: Response) => {
  const target = getTarget(String(req.params.id));
  if (!target) { res.apiError(404, 'NOT_FOUND', 'No such target'); return; }
  try { res.apiSuccess(await planPublish(target)); } catch (err) { publishFailed(res, err); }
});

/** Starts a publish; it goes on in the background. 202 with its record, to follow in the history. */
router.post('/targets/:id/publish', requireAdmin, async (req: Request, res: Response) => {
  const target = getTarget(String(req.params.id));
  if (!target) { res.apiError(404, 'NOT_FOUND', 'No such target'); return; }
  try {
    const { publish } = await startPublish(target);
    res.status(202);
    res.apiSuccess(publish);
  } catch (err) { publishFailed(res, err); }
});

/** The target's publishes, newest first. */
router.get('/targets/:id/publishes', requireAdmin, (req: Request, res: Response) => {
  const target = getTarget(String(req.params.id));
  if (!target) { res.apiError(404, 'NOT_FOUND', 'No such target'); return; }
  res.apiSuccess(listPublishes(target.id));
});

/** Puts the version an earlier publish sent back live. 202 with the new record. */
router.post('/publishes/:id/republish', requireAdmin, async (req: Request, res: Response) => {
  const from = getPublish(String(req.params.id));
  const target = from ? getTarget(from.targetId) : null;
  if (!from || !target) { res.apiError(404, 'NOT_FOUND', 'No such publish'); return; }
  try {
    const { publish } = await startRepublish(target, from);
    res.status(202);
    res.apiSuccess(publish);
  } catch (err) { publishFailed(res, err); }
});

/** The built site as a visitor would see it, for the owner only. Folders serve their index.html. */
router.get('/preview/{*file}', requireAdmin, (req: Request, res: Response) => {
  const parts = (req.params as { file?: string[] }).file ?? [];
  const pathname = req.originalUrl.split('?')[0]!;
  const dir = path.resolve(SITE_DIR());
  let target = path.resolve(dir, parts.join('/'));
  if (target !== dir && !target.startsWith(dir + path.sep)) { res.apiError(404, 'NOT_FOUND', 'Not found'); return; }
  let isDir = false;
  try { isDir = fs.statSync(target).isDirectory(); } catch { /* 404 below */ }
  if (isDir) {
    // The pages link relatively: a folder is only right with its trailing slash.
    if (!pathname.endsWith('/')) { res.redirect(301, `${pathname}/`); return; }
    target = path.join(target, 'index.html');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; frame-ancestors 'self'");
  res.setHeader('Cache-Control', 'no-store');
  if (!fs.existsSync(target)) {
    const notFound = path.join(dir, '404.html');
    if (!fs.existsSync(notFound)) { res.apiError(404, 'NOT_FOUND', 'The blog has not been built yet'); return; }
    // The site's 404 links from the domain's root (or the public address), as a host serves it at any depth; here the
    // site lives under the preview, so its links are made relative to the address asked for.
    const depth = pathname.slice(pathname.indexOf('/preview/') + '/preview/'.length).split('/').length - 1;
    res.status(404).type('html').send(previewNotFound(fs.readFileSync(notFound, 'utf8'), depth));
    return;
  }
  res.sendFile(target, { dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) res.apiError(404, 'NOT_FOUND', 'Not found');
  });
});
