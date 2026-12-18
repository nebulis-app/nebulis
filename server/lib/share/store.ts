/**
 * Albums, share links and the sharing settings.
 *
 * The tables are created here rather than in `db.ts`, the same way
 * `sessionProcessedImages` is created in `library/objects.ts`: they were added
 * after the original schema and are owned by this feature. The `appSettings`
 * columns use the `PRAGMA table_info` + `ALTER TABLE` migration pattern from
 * `db.ts`, and the whole thing is idempotent, so an old database gains them on
 * first import without touching an existing row.
 */
import { randomUUID } from 'crypto';
import db from '../db.js';
import { resolveSmartAlbum } from './smartAlbums.js';
import {
  ALBUM_DESCRIPTION_MAX,
  ALBUM_MAX_IMAGES,
  ALBUM_TITLE_MAX,
  AlbumRulesSchema,
  type AlbumCreateInput,
  type AlbumPatchInput,
  type AlbumRules,
  type ShareLanguage,
} from './schemas.js';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface Album {
  id: string;
  title: string;
  description: string;
  coverImageId: string | null;
  createdAt: number;
  updatedAt: number;
  /** Ordered, unique. A smart album's are what its rules hold now. */
  imageIds: string[];
  /** Set on a smart album; null for an album of chosen pictures. */
  rules: AlbumRules | null;
}

export interface AlbumSummary {
  id: string;
  title: string;
  description: string;
  coverImageId: string | null;
  createdAt: number;
  updatedAt: number;
  imageCount: number;
  rules: AlbumRules | null;
}

export interface ShareLink {
  id: string;
  /** Sealed by the caller; never returned by a route in plain text. */
  token: string;
  albumId: string;
  createdBy: string | null;
  createdAt: number;
  publishedAt: number | null;
  expiresAt: number;
  deletedAt: number | null;
  views: number;
  countViews: boolean;
  fullSize: boolean;
  lang: ShareLanguage;
  /** The pictures on the published page, in order; null for a link from before they were kept. */
  imageIds: string[] | null;
}

export interface CreateShareLinkInput {
  albumId: string;
  imageIds?: string[];
  token: string;
  createdBy?: string | null;
  expiresAt: number;
  countViews?: boolean;
  fullSize?: boolean;
  lang?: ShareLanguage;
}

/** The owner's choices about their own share pages. */
export interface ShareSettings {
  enabled: boolean;
  /** The name visitors use, e.g. a domain behind a tunnel. '' = not set. */
  publicUrl: string;
  /** Requests to that name see share pages and nothing else. */
  shareOnly: boolean;
}

export class ShareError extends Error {
  constructor(
    readonly code: 'INVALID' | 'NOT_FOUND' | 'COVER_NOT_IN_ALBUM',
    message: string,
  ) {
    super(message);
  }
}

interface AlbumRow {
  id: string;
  title: string;
  description: string;
  coverImageId: string | null;
  createdAt: number;
  updatedAt: number;
  rules: string | null;
}

interface ShareLinkRow {
  id: string;
  token: string;
  albumId: string;
  createdBy: string | null;
  createdAt: number;
  publishedAt: number | null;
  expiresAt: number;
  deletedAt: number | null;
  views: number;
  countViews: number;
  fullSize: number;
  lang: ShareLanguage;
  imageIds: string | null;
}

// ─── Schema ─────────────────────────────────────────────────────────────────

export function ensureShareSchema(handle: typeof db = db): void {
  handle.exec(`
    CREATE TABLE IF NOT EXISTS albums (
      id           TEXT PRIMARY KEY,
      title        TEXT NOT NULL DEFAULT '',
      description  TEXT NOT NULL DEFAULT '',
      coverImageId TEXT,
      createdAt    INTEGER NOT NULL,
      updatedAt    INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS albumImages (
      albumId          TEXT NOT NULL,
      processedImageId TEXT NOT NULL,
      position         INTEGER NOT NULL,
      PRIMARY KEY (albumId, processedImageId)
    );
    CREATE INDEX IF NOT EXISTS idx_albumImages_order ON albumImages(albumId, position);

    CREATE TABLE IF NOT EXISTS shareLinks (
      id          TEXT PRIMARY KEY,
      token       TEXT NOT NULL,
      albumId     TEXT NOT NULL,
      createdBy   TEXT,
      createdAt   INTEGER NOT NULL,
      publishedAt INTEGER,
      expiresAt   INTEGER NOT NULL,
      deletedAt   INTEGER,
      views       INTEGER NOT NULL DEFAULT 0,
      countViews  INTEGER NOT NULL DEFAULT 0,
      fullSize    INTEGER NOT NULL DEFAULT 0,
      lang        TEXT NOT NULL DEFAULT 'en'
    );
    CREATE INDEX IF NOT EXISTS idx_shareLinks_album ON shareLinks(albumId);
  `);

  // The owner's language was added after the first shareLinks table.
  const linkColumns = handle.prepare<[], { name: string }>('PRAGMA table_info(shareLinks)').all();
  if (!linkColumns.some(c => c.name === 'lang')) {
    handle.prepare("ALTER TABLE shareLinks ADD COLUMN lang TEXT NOT NULL DEFAULT 'en'").run();
  }

  // Smart albums, and what each link last published (a smart album's pictures move without the album being touched).
  if (!linkColumns.some(c => c.name === 'imageIds')) {
    handle.prepare('ALTER TABLE shareLinks ADD COLUMN imageIds TEXT').run();
  }
  const albumColumns = handle.prepare<[], { name: string }>('PRAGMA table_info(albums)').all();
  if (!albumColumns.some(c => c.name === 'rules')) {
    handle.prepare('ALTER TABLE albums ADD COLUMN rules TEXT').run();
  }

  // The hosted version stored each link's address and delete token. Both are
  // NOT NULL there, so a database that ran it could not take a new link.
  for (const name of ['url', 'deleteToken']) {
    if (linkColumns.some(c => c.name === name)) {
      handle.prepare(`ALTER TABLE shareLinks DROP COLUMN ${name}`).run();
    }
  }

  // The settings live on the single appSettings row, which is older than this
  // feature, so the columns are added to old and fresh databases alike.
  const settings = handle.prepare<[], { name: string }>('PRAGMA table_info(appSettings)').all();
  if (settings.length > 0) {
    for (const [name, ddl] of [
      ['shareEnabled', 'INTEGER NOT NULL DEFAULT 0'],
      ['sharePublicUrl', "TEXT NOT NULL DEFAULT ''"],
      ['sharePublicOnly', 'INTEGER NOT NULL DEFAULT 1'],
    ] as const) {
      if (!settings.some(c => c.name === name)) {
        handle.prepare(`ALTER TABLE appSettings ADD COLUMN ${name} ${ddl}`).run();
      }
    }
  }
}

ensureShareSchema();

// ─── Helpers ────────────────────────────────────────────────────────────────

function cleanTitle(value: string | undefined): string {
  return (value ?? '').trim().slice(0, ALBUM_TITLE_MAX);
}

function cleanDescription(value: string | undefined): string {
  return (value ?? '').slice(0, ALBUM_DESCRIPTION_MAX);
}

/** Keeps the first occurrence of each id, in order, and refuses more than the cap. */
function normalizeImageIds(ids: string[] | undefined): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const id of ids ?? []) {
    const clean = id.trim();
    if (clean === '' || seen.has(clean)) continue;
    seen.add(clean);
    unique.push(clean);
  }
  if (unique.length > ALBUM_MAX_IMAGES) {
    throw new ShareError('INVALID', `An album holds at most ${ALBUM_MAX_IMAGES} pictures`);
  }
  return unique;
}

/** Undefined means "pick the first picture"; null means "no cover"; anything else must be in the album. */
function resolveCover(cover: string | null | undefined, imageIds: string[]): string | null {
  if (cover === undefined) return imageIds[0] ?? null;
  if (cover === null) return null;
  if (!imageIds.includes(cover)) throw new ShareError('COVER_NOT_IN_ALBUM', 'The cover must be a picture in the album');
  return cover;
}

function parseIds(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string') : null;
  } catch {
    return null;
  }
}

function parseRules(raw: string | null): AlbumRules | null {
  if (!raw) return null;
  try {
    return AlbumRulesSchema.parse(JSON.parse(raw));
  } catch {
    // Still a smart album: rules an older or newer server wrote must not turn it into an empty album of chosen pictures.
    return AlbumRulesSchema.parse({});
  }
}

function toShareLink(row: ShareLinkRow): ShareLink {
  return { ...row, imageIds: parseIds(row.imageIds), countViews: row.countViews === 1, fullSize: row.fullSize === 1, lang: (row.lang || 'en') as ShareLanguage };
}

function toAlbum(row: AlbumRow): Album {
  const rules = parseRules(row.rules);
  if (!rules) return { ...row, rules, imageIds: albumImages(row.id) };
  const imageIds = resolveSmartAlbum(rules);
  return { ...row, rules, imageIds, coverImageId: imageIds[0] ?? null };
}

function albumImages(id: string): string[] {
  return db.prepare<[string], { processedImageId: string }>(
    'SELECT processedImageId FROM albumImages WHERE albumId = ? ORDER BY position ASC',
  ).all(id).map(r => r.processedImageId);
}

function albumRow(id: string): AlbumRow | null {
  return db.prepare<[string], AlbumRow>('SELECT * FROM albums WHERE id = ?').get(id) ?? null;
}

function writeImages(albumId: string, imageIds: string[]): void {
  db.prepare('DELETE FROM albumImages WHERE albumId = ?').run(albumId);
  const insert = db.prepare('INSERT INTO albumImages (albumId, processedImageId, position) VALUES (?, ?, ?)');
  imageIds.forEach((processedImageId, position) => insert.run(albumId, processedImageId, position));
}

// ─── Albums ─────────────────────────────────────────────────────────────────

export function listAlbums(): AlbumSummary[] {
  const rows = db.prepare<[], AlbumRow>('SELECT * FROM albums ORDER BY updatedAt DESC, createdAt DESC').all();
  const counts = db.prepare<[], { albumId: string; n: number }>(
    'SELECT albumId, COUNT(*) AS n FROM albumImages GROUP BY albumId',
  ).all();
  const byAlbum = new Map(counts.map(c => [c.albumId, c.n]));
  return rows.map(row => {
    if (!row.rules) return { ...row, rules: null, imageCount: byAlbum.get(row.id) ?? 0 };
    const { imageIds, ...album } = toAlbum(row);
    return { ...album, imageCount: imageIds.length };
  });
}

export function getAlbum(id: string): Album | null {
  const row = albumRow(id);
  return row ? toAlbum(row) : null;
}

export function createAlbum(input: AlbumCreateInput): Album {
  if (input.rules && (input.imageIds || input.coverImageId)) throw new ShareError('INVALID', 'A smart album picks its own pictures');
  const imageIds = normalizeImageIds(input.imageIds);
  const coverImageId = resolveCover(input.coverImageId, imageIds);
  const now = Date.now();
  const id = randomUUID();
  db.transaction(() => {
    db.prepare('INSERT INTO albums (id, title, description, coverImageId, rules, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, cleanTitle(input.title), cleanDescription(input.description), coverImageId, input.rules ? JSON.stringify(input.rules) : null, now, now);
    writeImages(id, imageIds);
  })();
  return getAlbum(id)!;
}

export function updateAlbum(id: string, input: AlbumPatchInput): Album {
  const existing = albumRow(id);
  if (!existing) throw new ShareError('NOT_FOUND', 'Album not found');
  if (existing.rules) {
    if (input.imageIds !== undefined || input.coverImageId !== undefined) throw new ShareError('INVALID', 'A smart album picks its own pictures');
    db.prepare('UPDATE albums SET title = ?, description = ?, rules = ?, updatedAt = ? WHERE id = ?').run(
      input.title === undefined ? existing.title : cleanTitle(input.title),
      input.description === undefined ? existing.description : cleanDescription(input.description),
      input.rules ? JSON.stringify(input.rules) : existing.rules,
      Date.now(),
      id,
    );
    return getAlbum(id)!;
  }
  if (input.rules) throw new ShareError('INVALID', 'An album of chosen pictures cannot become a smart album');

  const imageIds = input.imageIds === undefined ? albumImages(id) : normalizeImageIds(input.imageIds);
  const coverImageId = input.coverImageId === undefined
    ? (existing.coverImageId && imageIds.includes(existing.coverImageId) ? existing.coverImageId : imageIds[0] ?? null)
    : resolveCover(input.coverImageId, imageIds);

  db.transaction(() => {
    db.prepare('UPDATE albums SET title = ?, description = ?, coverImageId = ?, updatedAt = ? WHERE id = ?').run(
      input.title === undefined ? existing.title : cleanTitle(input.title),
      input.description === undefined ? existing.description : cleanDescription(input.description),
      coverImageId,
      Date.now(),
      id,
    );
    if (input.imageIds !== undefined) writeImages(id, imageIds);
  })();
  return getAlbum(id)!;
}

/** Deletes the album, its picture order, and every local share link it owns. */
export function deleteAlbum(id: string): boolean {
  return db.transaction(() => {
    const found = db.prepare('DELETE FROM albums WHERE id = ?').run(id).changes > 0;
    if (!found) return false;
    db.prepare('DELETE FROM albumImages WHERE albumId = ?').run(id);
    db.prepare('DELETE FROM shareLinks WHERE albumId = ?').run(id);
    return true;
  })();
}

export function setAlbumImages(id: string, imageIds: string[]): Album {
  return updateAlbum(id, { imageIds });
}

export function addImageToAlbum(id: string, processedImageId: string): Album {
  const existing = albumRow(id);
  if (!existing) throw new ShareError('NOT_FOUND', 'Album not found');
  if (existing.rules) throw new ShareError('INVALID', 'A smart album picks its own pictures');
  const current = albumImages(id);
  const clean = processedImageId.trim();
  if (clean === '' || current.includes(clean)) return getAlbum(id)!;
  if (current.length >= ALBUM_MAX_IMAGES) {
    throw new ShareError('INVALID', `An album holds at most ${ALBUM_MAX_IMAGES} pictures`);
  }
  db.prepare('INSERT INTO albumImages (albumId, processedImageId, position) VALUES (?, ?, ?)')
    .run(id, clean, current.length);
  db.prepare('UPDATE albums SET updatedAt = ? WHERE id = ?').run(Date.now(), id);
  return getAlbum(id)!;
}

export function removeImageFromAlbum(id: string, processedImageId: string): Album {
  const existing = albumRow(id);
  if (!existing) throw new ShareError('NOT_FOUND', 'Album not found');
  db.transaction(() => {
    db.prepare('DELETE FROM albumImages WHERE albumId = ? AND processedImageId = ?').run(id, processedImageId);
    const remaining = albumImages(id);
    // Keep positions dense so "image n" on the published page stays 1-based.
    remaining.forEach((imageId, position) => {
      db.prepare('UPDATE albumImages SET position = ? WHERE albumId = ? AND processedImageId = ?').run(position, id, imageId);
    });
    const cover = existing.coverImageId && remaining.includes(existing.coverImageId)
      ? existing.coverImageId
      : remaining[0] ?? null;
    db.prepare('UPDATE albums SET coverImageId = ?, updatedAt = ? WHERE id = ?').run(cover, Date.now(), id);
  })();
  return getAlbum(id)!;
}

// ─── Share links ────────────────────────────────────────────────────────────

export function listShareLinks(): ShareLink[] {
  return db.prepare<[], ShareLinkRow>('SELECT * FROM shareLinks ORDER BY createdAt DESC').all().map(toShareLink);
}

export function getShareLink(id: string): ShareLink | null {
  const row = db.prepare<[string], ShareLinkRow>('SELECT * FROM shareLinks WHERE id = ?').get(id);
  return row ? toShareLink(row) : null;
}

export function listShareLinksForAlbum(albumId: string): ShareLink[] {
  return db.prepare<[string], ShareLinkRow>('SELECT * FROM shareLinks WHERE albumId = ? ORDER BY createdAt DESC')
    .all(albumId).map(toShareLink);
}

export function createShareLink(input: CreateShareLinkInput): ShareLink {
  const album = albumRow(input.albumId);
  if (!album) throw new ShareError('NOT_FOUND', 'Album not found');
  const now = Date.now();
  const id = randomUUID();
  db.prepare(`INSERT INTO shareLinks
      (id, token, albumId, createdBy, createdAt, publishedAt, expiresAt, deletedAt, views, countViews, fullSize, lang, imageIds)
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?)`).run(
    id,
    input.token,
    input.albumId,
    input.createdBy ?? null,
    now,
    now,
    input.expiresAt,
    input.countViews ? 1 : 0,
    input.fullSize ? 1 : 0,
    input.lang ?? 'en',
    input.imageIds ? JSON.stringify(input.imageIds) : null,
  );
  return getShareLink(id)!;
}

export interface ShareLinkPatch {
  expiresAt?: number;
  publishedAt?: number | null;
  views?: number;
  deletedAt?: number | null;
  imageIds?: string[];
}

export function updateShareLink(id: string, patch: ShareLinkPatch): ShareLink | null {
  const existing = getShareLink(id);
  if (!existing) return null;
  const imageIds = patch.imageIds ?? existing.imageIds;
  db.prepare('UPDATE shareLinks SET expiresAt = ?, publishedAt = ?, views = ?, deletedAt = ?, imageIds = ? WHERE id = ?').run(
    patch.expiresAt ?? existing.expiresAt,
    patch.publishedAt === undefined ? existing.publishedAt : patch.publishedAt,
    patch.views ?? existing.views,
    patch.deletedAt === undefined ? existing.deletedAt : patch.deletedAt,
    imageIds ? JSON.stringify(imageIds) : null,
    id,
  );
  return getShareLink(id);
}

export function countShareView(id: string): void {
  db.prepare('UPDATE shareLinks SET views = views + 1 WHERE id = ? AND countViews = 1').run(id);
}

export function deleteShareLink(id: string): boolean {
  return db.prepare('DELETE FROM shareLinks WHERE id = ?').run(id).changes > 0;
}

// ─── Settings ───────────────────────────────────────────────────────────────

export function getShareSettings(): ShareSettings {
  const row = db.prepare<[], { shareEnabled: number; sharePublicUrl: string; sharePublicOnly: number }>(
    'SELECT shareEnabled, sharePublicUrl, sharePublicOnly FROM appSettings WHERE id = 1',
  ).get();
  return { enabled: row?.shareEnabled === 1, publicUrl: row?.sharePublicUrl ?? '', shareOnly: (row?.sharePublicOnly ?? 1) === 1 };
}

export function setShareSettings(patch: Partial<ShareSettings>): ShareSettings {
  const next = { ...getShareSettings(), ...patch };
  db.prepare(`INSERT INTO appSettings (id, shareEnabled, sharePublicUrl, sharePublicOnly) VALUES (1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET shareEnabled = excluded.shareEnabled, sharePublicUrl = excluded.sharePublicUrl,
        sharePublicOnly = excluded.sharePublicOnly`)
    .run(next.enabled ? 1 : 0, next.publicUrl, next.shareOnly ? 1 : 0);
  return next;
}
