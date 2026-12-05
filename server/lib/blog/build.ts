/**
 * Builds the blog into DATA_DIR/blog/site: gathers the published posts and their facts, renders their pictures (fresh
 * JPEG re-encodes, so no metadata), and writes the pages from site.ts. Only files whose bytes changed are written, and
 * files the site no longer has are removed, so a publish can send just the difference.
 *
 * Picture files are named from a hash of the image and its modification time, never from the image's name or id.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { renderShareImage, type ShareRender } from '../share/shareImage.js';
import { SHARE_FONTS, shareFontPath } from '../share/shareFonts.js';
import { getProcessedImageFile, getProcessedImageRecord } from '../library/processed.js';
import { visibleFacts } from './facts.js';
import { renderMarkdown, plainText } from './markdown.js';
import { listPosts, slugify, sortPosts, viewPost } from './posts.js';
import { AVATAR_FILE, BLOG_DIR, getBlogSettings } from './settings.js';
import { siteFiles, type SiteImageSize, type SitePicture, type SitePost, type SiteSeries, type SiteSeriesPicture } from './site.js';
import { albumImages, listAlbums, seriesPath } from '../share/albums.js';
import { stmts as objectStmts } from '../library/objects.js';

export const SITE_DIR = () => path.join(BLOG_DIR(), 'site');

/** The widths a picture is offered at, smallest first; `full` only when a post links the full size. */
const SIZES: ShareRender[] = ['thumb', 'card', 'screen'];

export interface BuildResult {
  files: number;
  written: number;
  removed: number;
  posts: number;
  /** Posts whose picture could not be rendered (gone, or a format with no renderer). */
  missingPictures: string[];
}

function imageKey(processedImageId: string): string | null {
  const src = getProcessedImageFile(processedImageId);
  if (!src) return null;
  let mtime = 0;
  try { mtime = Math.round(fs.statSync(src.abs).mtimeMs); } catch { return null; }
  return crypto.createHash('sha256').update(`${processedImageId}\n${mtime}`).digest('hex').slice(0, 16);
}

async function pictureOf(processedImageId: string | null, withFull: boolean, binary: Map<string, string>): Promise<SitePicture | null> {
  if (!processedImageId) return null;
  const key = imageKey(processedImageId);
  if (!key) return null;
  const sizes: SiteImageSize[] = [];
  const add = async (kind: ShareRender): Promise<SiteImageSize | null> => {
    const r = await renderShareImage(processedImageId, kind);
    if (!r) return null;
    const file = `img/${key}-${kind}.jpg`;
    binary.set(file, r.file);
    return { file, width: r.width, height: r.height };
  };
  for (const kind of SIZES) {
    const s = await add(kind);
    // A small image gives the same size twice: keep one.
    if (s && !sizes.some(x => x.width === s.width)) sizes.push(s);
  }
  if (sizes.length === 0) return null;
  const full = withFull ? await add('full') : null;
  return { sizes, full };
}

/** What the site is made of: text files by path, and binary files by path → their source on disk. */
export async function gatherSite(): Promise<{ text: Map<string, string>; binary: Map<string, string>; posts: number; missingPictures: string[] }> {
  const settings = getBlogSettings();
  const binary = new Map<string, string>();
  const missingPictures: string[] = [];
  const published = sortPosts(listPosts().filter(p => p.status === 'published' && p.publishedAt));
  const posts: SitePost[] = [];
  for (const post of published) {
    const view = viewPost(post);
    const picture = await pictureOf(post.processedImageId, post.fullSize, binary);
    if (post.processedImageId && !picture) missingPictures.push(post.title);
    const facts = visibleFacts(view.facts, post.hiddenFacts);
    posts.push({
      slug: post.slug,
      kind: post.kind,
      title: post.title,
      publishedAt: post.publishedAt!,
      updatedAt: post.updatedAt,
      bodyHtml: renderMarkdown(post.body),
      excerpt: plainText(post.body, 220),
      tags: view.allTags.map(name => ({ name, slug: slugify(name) || 'tag' })),
      facts,
      picture,
      pictureAlt: view.facts.object?.name ?? post.title,
      fullSize: post.fullSize,
    });
  }
  const series = await gatherSeries(posts, binary);
  if (settings.hasAvatar) binary.set('avatar.jpg', AVATAR_FILE());
  for (const font of SHARE_FONTS) {
    const file = shareFontPath(font);
    if (file) binary.set(`fonts/${font}.woff2`, file);
  }
  const text = siteFiles({ settings, posts, series, aboutHtml: renderMarkdown(settings.about), hasAvatar: settings.hasAvatar });
  return { text, binary, posts: posts.length, missingPictures };
}

/** The albums on the blog, as series. Their posts are the published ones only. */
async function gatherSeries(posts: SitePost[], binary: Map<string, string>): Promise<SiteSeries[]> {
  const out: SiteSeries[] = [];
  const published = new Map(listPosts().filter(p => p.status === 'published').map(p => [p.id, p]));
  const shown = new Set(posts.map(p => p.slug));
  for (const album of listAlbums().filter(a => a.blog !== 'off')) {
    const pictures: SiteSeriesPicture[] = [];
    let cover: SiteImageSize | null = null;
    for (const id of albumImages(album)) {
      const picture = await pictureOf(id, false, binary);
      if (!picture) continue;
      const record = getProcessedImageRecord(id);
      const object = record ? objectStmts.getObject.get(record.objectId) : null;
      // The image's own title, else its object: never its file name.
      pictures.push({ picture, caption: record?.title || object?.objectName || object?.catalogId || album.title });
      if (id === album.coverImageId || !cover) cover = picture.sizes[0] ?? null;
    }
    const postSlugs = album.postIds.map(id => published.get(id)?.slug).filter((s): s is string => !!s && shown.has(s));
    cover ??= posts.find(p => postSlugs.includes(p.slug) && p.picture)?.picture?.sizes[0] ?? null;
    const listed = album.blog === 'listed';
    out.push({
      title: album.title,
      descriptionHtml: album.description ? renderMarkdown(album.description) : '',
      excerpt: album.description ? plainText(album.description, 220) : '',
      at: seriesPath(album)!,
      listed,
      postSlugs,
      pictures,
      cover,
      updatedAt: album.updatedAt,
    });
  }
  // Listed first by title, so the order does not depend on the database's.
  return out.sort((a, b) => a.title.localeCompare(b.title) || a.at.localeCompare(b.at));
}

function sameBytes(file: string, bytes: Buffer): boolean {
  try {
    const st = fs.statSync(file);
    if (st.size !== bytes.length) return false;
    return fs.readFileSync(file).equals(bytes);
  } catch { return false; }
}

function walk(dir: string, base = ''): string[] {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name), `${base}${e.name}/`) : [`${base}${e.name}`]));
}

let running: Promise<BuildResult> | null = null;

/** Builds the site in place. Two builds at once share one run. `full`: rewrite every file. */
export function buildSite(opts: { full?: boolean } = {}): Promise<BuildResult> {
  running ??= (async () => {
    try {
      const out = SITE_DIR();
      if (opts.full) fs.rmSync(out, { recursive: true, force: true });
      fs.mkdirSync(out, { recursive: true });
      const { text, binary, posts, missingPictures } = await gatherSite();
      const wanted = new Set<string>([...text.keys(), ...binary.keys()]);
      let written = 0;
      const put = (rel: string, bytes: Buffer) => {
        const file = path.join(out, rel);
        if (sameBytes(file, bytes)) return;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, bytes);
        fs.renameSync(tmp, file);
        written++;
      };
      for (const [rel, content] of text) put(rel, Buffer.from(content, 'utf8'));
      for (const [rel, source] of binary) put(rel, fs.readFileSync(source));
      let removed = 0;
      for (const rel of walk(out)) {
        if (!wanted.has(rel)) { fs.rmSync(path.join(out, rel), { force: true }); removed++; }
      }
      removeEmptyDirs(out);
      return { files: wanted.size, written, removed, posts, missingPictures };
    } finally {
      running = null;
    }
  })();
  return running;
}

function removeEmptyDirs(dir: string): boolean {
  let empty = true;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      const sub = path.join(dir, e.name);
      if (removeEmptyDirs(sub)) fs.rmdirSync(sub);
      else empty = false;
    } else empty = false;
  }
  return empty;
}

/** The built site's files, relative, sorted (the zip and the publish targets read this). */
export function builtFiles(): string[] {
  return walk(SITE_DIR()).filter(f => !f.endsWith('.tmp')).sort();
}
