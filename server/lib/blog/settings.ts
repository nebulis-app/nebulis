/**
 * The blog's own settings: what it is called, its colour, the About page, the language its pages are written in, and the
 * address it is published at (for the feed, the sitemap and share cards; the pages themselves link relatively, so the
 * site works wherever it is put). The avatar is a small square JPEG kept beside the built site.
 */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import db from '../db.js';
import { DATA_DIR } from '../paths.js';

export const BLOG_LANGS = ['en', 'fr', 'de', 'nl', 'es'] as const;
export type BlogLang = (typeof BLOG_LANGS)[number];

export interface BlogSettings {
  title: string;
  subtitle: string;
  /** Who the pictures and words are by, for the copyright line; the blog's name when empty. */
  author: string;
  /** #rrggbb; the Nebulis amber by default. */
  accent: string;
  /** Markdown, for the About page. */
  about: string;
  lang: BlogLang;
  /** Where the blog is published (https://…/), or empty when not known yet. */
  publicUrl: string;
  hasAvatar: boolean;
}

export const BLOG_DIR = () => path.join(DATA_DIR, 'blog');
export const AVATAR_FILE = () => path.join(BLOG_DIR(), 'avatar.jpg');

export const DEFAULT_ACCENT = '#f59e0b';

const stmts = {
  get: db.prepare<[], { data: string }>('SELECT data FROM blogSettings WHERE id = 1'),
  set: db.prepare('UPDATE blogSettings SET data = ? WHERE id = 1'),
};

const isLang = (v: unknown): v is BlogLang => typeof v === 'string' && BLOG_LANGS.some(l => l === v);

/** A public address as the blog links to it: http(s), ending with a slash. Empty for anything else. */
export function cleanPublicUrl(value: string): string {
  const v = value.trim();
  if (!v) return '';
  let u: URL;
  try { u = new URL(v); } catch { return ''; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  u.search = '';
  u.hash = '';
  return u.toString().replace(/\/?$/, '/');
}



export function getBlogSettings(): BlogSettings {
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(stmts.get.get()?.data ?? '{}') as Record<string, unknown>; } catch { raw = {}; }
  const str = (k: string) => (typeof raw[k] === 'string' ? (raw[k] as string) : '');
  return {
    title: str('title') || 'My astrophotography',
    subtitle: str('subtitle'),
    author: str('author'),
    accent: /^#[0-9a-f]{6}$/i.test(str('accent')) ? str('accent').toLowerCase() : DEFAULT_ACCENT,
    about: str('about'),
    lang: isLang(raw.lang) ? raw.lang : 'en',
    publicUrl: cleanPublicUrl(str('publicUrl')),
    hasAvatar: fs.existsSync(AVATAR_FILE()),
  };
}

export type BlogSettingsInput = Partial<Omit<BlogSettings, 'hasAvatar'>>;

export function updateBlogSettings(input: BlogSettingsInput): BlogSettings {
  const now = getBlogSettings();
  const next = {
    acceptedFindings: getAcceptedFindings(),
    title: input.title !== undefined ? input.title.replace(/\s+/g, ' ').trim().slice(0, 120) : now.title,
    subtitle: input.subtitle !== undefined ? input.subtitle.replace(/\s+/g, ' ').trim().slice(0, 200) : now.subtitle,
    author: input.author !== undefined ? input.author.replace(/\s+/g, ' ').trim().slice(0, 120) : now.author,
    accent: input.accent !== undefined && /^#[0-9a-f]{6}$/i.test(input.accent) ? input.accent.toLowerCase() : now.accent,
    about: input.about !== undefined ? input.about.slice(0, 20_000) : now.about,
    lang: input.lang !== undefined && isLang(input.lang) ? input.lang : now.lang,
    publicUrl: input.publicUrl !== undefined ? cleanPublicUrl(input.publicUrl) : now.publicUrl,
  };
  stmts.set.run(JSON.stringify(next));
  return getBlogSettings();
}

/** The avatar, re-encoded square at 256 px with no metadata. */
export async function setBlogAvatar(sourceFile: string): Promise<void> {
  fs.mkdirSync(BLOG_DIR(), { recursive: true });
  const tmp = `${AVATAR_FILE()}.${process.pid}.tmp`;
  await sharp(sourceFile).rotate().toColorspace('srgb').resize(256, 256, { fit: 'cover' }).jpeg({ quality: 88, mozjpeg: true }).toFile(tmp);
  fs.renameSync(tmp, AVATAR_FILE());
}

export function removeBlogAvatar(): void {
  fs.rmSync(AVATAR_FILE(), { force: true });
}

/** The privacy check's findings the user has accepted (lib/blog/privacy.ts), by id. Kept beside the settings. */
export function getAcceptedFindings(): string[] {
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(stmts.get.get()?.data ?? '{}') as Record<string, unknown>; } catch { raw = {}; }
  const list = raw.acceptedFindings;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x)) : [];
}

export function setAcceptedFindings(ids: string[]): void {
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(stmts.get.get()?.data ?? '{}') as Record<string, unknown>; } catch { raw = {}; }
  const clean = [...new Set(ids.filter(x => /^[0-9a-f]{16}$/.test(x)))].sort().slice(0, 5000);
  stmts.set.run(JSON.stringify({ ...raw, acceptedFindings: clean }));
}
