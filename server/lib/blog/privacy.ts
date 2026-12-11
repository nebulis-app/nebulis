/**
 * What goes out with the blog, checked before it does. The site is built from what the user writes, and a post can say
 * more than its writer meant: the garden's coordinates, the ASIAIR's address, a path on the NAS. This reads the built
 * site as a visitor would get it and lists what looks private, with the posts it comes from.
 *
 * A finding is fixed (the post changes, the next build no longer has it) or accepted: an accepted finding is remembered
 * by what it found, so the same text stays accepted and anything new is checked again.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import db from '../db.js';
import { builtFiles, SITE_DIR } from './build.js';
import { listPosts } from './posts.js';
import { getAcceptedFindings } from './settings.js';
import { SITE_WORDS } from './siteI18n.js';

export const FINDING_KINDS = ['site-position', 'coordinates', 'site-name', 'address', 'device', 'path', 'file-name', 'email', 'metadata'] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export interface Finding {
  /** Stable for the same kind and text, so an accepted finding stays accepted. */
  id: string;
  kind: FindingKind;
  /** What was found, as written. */
  match: string;
  /** A few words around it. */
  context: string;
  /** The site's files that have it. */
  files: string[];
  /** The posts it comes from (their page has it). */
  posts: { id: string; slug: string; title: string }[];
  accepted: boolean;
}

export interface CheckResult {
  findings: Finding[];
  /** Findings neither fixed nor accepted: publishing waits for them. */
  blocking: number;
  files: number;
}

const TEXT = /\.(html|xml|txt)$/;
const PICTURE = /\.(jpe?g|png|webp)$/i;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Entities decoded twice: a feed's content is HTML escaped inside XML. */
function decode(s: string): string {
  const once = (x: string) => x.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
  return once(once(s));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Rule { kind: FindingKind; re: RegExp; keep?: (m: RegExpExecArray) => boolean }

const octet = (v: string) => Number(v) <= 255;

/** The patterns every blog is checked for. */
const RULES: Rule[] = [
  // 48.8566, 2.3522 / 48.8566 2.3522: a decimal pair that reads as a latitude and a longitude.
  {
    kind: 'coordinates',
    re: /(?<![\d.])-?\d{1,2}\.\d{3,}\s*[,;/ ]\s*-?\d{1,3}\.\d{3,}(?![\d.])/g,
    keep: m => {
      const [a, b] = m[0].split(/\s*[,;/ ]\s*/).map(Number);
      return a !== undefined && b !== undefined && Math.abs(a) <= 90 && Math.abs(b) <= 180;
    },
  },
  // 48°51'24" N, 2° 21′ E
  { kind: 'coordinates', re: /\b\d{1,3}\s*°\s*\d{1,2}\s*['′’]\s*(?:\d{1,2}(?:[.,]\d+)?\s*["″”]\s*)?[NSEWO]\b/g },
  // lat: 48.85, longitude=2.35
  { kind: 'coordinates', re: /\b(?:lat(?:itude)?|lon(?:g(?:itude)?)?)\b\s*[:=]?\s*-?\d{1,3}[.,]\d{2,}/gi },
  // An IPv4 address, not part of a longer dotted number.
  {
    kind: 'address',
    re: /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.]*\d)/g,
    keep: m => [m[1], m[2], m[3], m[4]].every(v => v !== undefined && octet(v)),
  },
  { kind: 'address', re: /\b(?:localhost|[a-z0-9-]+\.(?:local|lan|home\.arpa|internal))\b/gi },
  { kind: 'path', re: /(?<![\w.])\/(?:home|Users|mnt|media|Volumes|srv|private|var|data|volume\d)\/[^\s"'<>)]+/g },
  { kind: 'path', re: /\b[A-Za-z]:\\[^\s"'<>]+/g },
  { kind: 'path', re: /\\\\[\w.-]+\\[^\s"'<>]+/g },
  { kind: 'path', re: /\b(?:smb|afp|nfs|file|sftp|ftp):\/\/[^\s"'<>]+/gi },
  // The telescopes' own files: a FITS or a raw frame by name.
  { kind: 'file-name', re: /\b[\w.-]+\.(?:fits?|fts|xisf|ser|cr[23]|nef|arw|raf|orf|dng|tiff?)\b/gi },
  { kind: 'email', re: /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g },
];

interface SiteRow { name: string; latitude: number | null; longitude: number | null }
interface DeviceRow { hostname: string | null; shareName: string | null; username: string | null; localPath: string | null }

/** The blog's own words in every language (Home, Tags, Night…), lower-cased. */
function themeWords(): Set<string> {
  const out = new Set<string>();
  const add = (v: unknown): void => {
    if (typeof v === 'string') out.add(v.trim().toLowerCase());
    else if (v && typeof v === 'object') for (const x of Object.values(v)) add(x);
  };
  for (const words of Object.values(SITE_WORDS)) add(words);
  return out;
}

/** Patterns from the user's own data: their observing sites and how Nebulis reaches their telescopes. */
function ownRules(): Rule[] {
  const rules: Rule[] = [];
  const sites = db.prepare<[], SiteRow>('SELECT name, latitude, longitude FROM observingSites').all();
  const theme = themeWords();
  for (const site of sites) {
    const name = site.name.trim();
    // A site named like one of the blog's own words ("Home") would flag every page's navigation, and says nothing about
    // where the site is.
    if (name.length >= 3 && !theme.has(name.toLowerCase())) rules.push({ kind: 'site-name', re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(name)}(?![\\p{L}\\p{N}])`, 'giu') });
    // The site's own latitude or longitude, to two decimals or more (about a kilometre).
    for (const v of [site.latitude, site.longitude]) {
      if (v === null || !Number.isFinite(v)) continue;
      const fixed = Math.abs(v).toFixed(2);
      rules.push({ kind: 'site-position', re: new RegExp(`(?<![\\d.])-?${escapeRe(fixed)}\\d*(?![\\d])`, 'g') });
    }
  }
  const devices = db.prepare<[], DeviceRow>('SELECT hostname, shareName, username, localPath FROM telescopeProfiles').all();
  for (const d of devices) {
    for (const v of [d.hostname, d.shareName, d.username, d.localPath]) {
      const t = v?.trim();
      if (t && t.length >= 3) rules.push({ kind: 'device', re: new RegExp(`(?<![\\w])${escapeRe(t)}(?![\\w])`, 'gi') });
    }
  }
  return rules;
}

const findingId = (kind: FindingKind, match: string) =>
  crypto.createHash('sha256').update(`${kind}\n${match.toLowerCase()}`).digest('hex').slice(0, 16);

function contextOf(text: string, index: number, length: number): string {
  const from = Math.max(0, index - 40);
  const to = Math.min(text.length, index + length + 40);
  return `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`;
}

/** The visible text and attribute values of a page, without the tags and with the entities decoded. */
function readable(raw: string): string {
  const decoded = decode(raw);
  // Attribute values stay (alt, title, content), tag names and attribute names go.
  return decoded
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, tag => ` ${[...tag.matchAll(/\s[\w:-]+="([^"]*)"/g)].map(m => m[1]).join(' ')} `);
}

/** The picture's metadata a visitor could read: EXIF (with GPS), XMP, IPTC, comments. */
async function pictureMetadata(file: string): Promise<string[]> {
  try {
    const m = await sharp(file).metadata();
    const found: string[] = [];
    if (m.exif && m.exif.length > 0) found.push('EXIF');
    if (m.xmp && m.xmp.length > 0) found.push('XMP');
    if (m.iptc && m.iptc.length > 0) found.push('IPTC');
    if (m.comments && m.comments.length > 0) found.push('comments');
    return found;
  } catch {
    return [];
  }
}

/** Checks the built site. */
export async function checkSite(): Promise<CheckResult> {
  const dir = SITE_DIR();
  const files = builtFiles();
  const rules = [...RULES, ...ownRules()];
  const accepted = new Set(getAcceptedFindings());
  const posts = new Map(listPosts().filter(p => p.status === 'published').map(p => [p.slug, p]));
  const byId = new Map<string, Omit<Finding, 'accepted'>>();

  const add = (kind: FindingKind, match: string, context: string, file: string) => {
    const id = findingId(kind, match);
    const f = byId.get(id) ?? { id, kind, match, context, files: [], posts: [] };
    if (!f.files.includes(file)) f.files.push(file);
    const slug = /^posts\/([^/]+)\/index\.html$/.exec(file)?.[1];
    const post = slug ? posts.get(slug) : undefined;
    if (post && !f.posts.some(p => p.id === post.id)) {
      f.posts.push({ id: post.id, slug: post.slug, title: post.title });
      // The post's own page says it best.
      f.context = context;
    }
    byId.set(id, f);
  };

  for (const rel of files) {
    const abs = path.join(dir, rel);
    if (TEXT.test(rel)) {
      const text = readable(fs.readFileSync(abs, 'utf8'));
      for (const rule of rules) {
        rule.re.lastIndex = 0;
        for (let m = rule.re.exec(text); m; m = rule.re.exec(text)) {
          if (m[0].length === 0) { rule.re.lastIndex++; continue; }
          if (rule.keep && !rule.keep(m)) continue;
          add(rule.kind, m[0], contextOf(text, m.index, m[0].length), rel);
        }
      }
    } else if (PICTURE.test(rel)) {
      const found = await pictureMetadata(abs);
      if (found.length > 0) add('metadata', `${rel}: ${found.join(', ')}`, found.join(', '), rel);
    }
  }

  const findings = [...byId.values()]
    .map(f => ({ ...f, files: f.files.sort(), accepted: accepted.has(f.id) }))
    .sort((a, b) => Number(a.accepted) - Number(b.accepted) || FINDING_KINDS.indexOf(a.kind) - FINDING_KINDS.indexOf(b.kind) || a.match.localeCompare(b.match));
  return { findings, blocking: findings.filter(f => !f.accepted).length, files: files.length };
}
