/**
 * Public share links: a read-only page for one processed image, served at `/s/<token>` without a session.
 *
 * The token is 32 random bytes (base64url), the only credential. It is looked up by its SHA-256, so the table never
 * answers a raw token, and kept sealed with the data key (crypto/secretBox.ts) so "My shares" can show the link
 * again. A share covers exactly one processed image: the public routes never take a path or an id from the visitor.
 */
import crypto from 'crypto';
import db from '../db.js';
import { decrypt, encrypt } from '../crypto/secretBox.js';

import { SHARE_BLOCKS, type ShareBlock, type ShareImageSize } from './shareConstants.js';

export { SHARE_BLOCKS, SHARE_IMAGE_SIZES, type ShareBlock, type ShareImageSize } from './shareConstants.js';

export interface Share {
  id: string;
  /** One processed image, or an album (a gallery with a page per image). */
  kind: 'image' | 'album';
  /** The image's object and the image itself; empty for an album share. */
  objectId: string;
  processedImageId: string;
  /** The album an album share opens; null for an image share. */
  albumId: string | null;
  blocks: ShareBlock[];
  imageSize: ShareImageSize;
  /** The page's title as the owner chose it; empty for the image's own title. */
  title: string;
  note: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  views: number;
  lastViewedAt: string | null;
}

interface ShareRow {
  id: string;
  tokenHash: string;
  tokenSealed: string;
  kind: string;
  objectId: string;
  processedImageId: string;
  blocksJson: string;
  imageSize: string;
  title: string;
  note: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  views: number;
  lastViewedAt: string | null;
  albumId: string | null;
}

const stmts = {
  insert: db.prepare(
    `INSERT INTO shares (id, tokenHash, tokenSealed, kind, objectId, processedImageId, albumId, blocksJson, imageSize, title, note, createdAt, expiresAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ),
  byHash: db.prepare<[string], ShareRow>('SELECT * FROM shares WHERE tokenHash = ?'),
  byId: db.prepare<[string], ShareRow>('SELECT * FROM shares WHERE id = ?'),
  all: db.prepare<[], ShareRow>('SELECT * FROM shares ORDER BY createdAt DESC'),
  revoke: db.prepare('UPDATE shares SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL'),
  remove: db.prepare('DELETE FROM shares WHERE id = ?'),
  view: db.prepare('UPDATE shares SET views = views + 1, lastViewedAt = ? WHERE id = ?'),
};

export function hashShareToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Only the token's own alphabet and length are looked up: anything else is not a share. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

function isShareBlock(v: unknown): v is ShareBlock {
  return typeof v === 'string' && SHARE_BLOCKS.some(b => b === v);
}

function fromRow(row: ShareRow): Share {
  let blocks: ShareBlock[] = [];
  try {
    const parsed: unknown = JSON.parse(row.blocksJson);
    if (Array.isArray(parsed)) blocks = parsed.filter(isShareBlock);
  } catch { /* none */ }
  return {
    id: row.id,
    kind: row.kind === 'album' ? 'album' : 'image',
    albumId: row.albumId ?? null,
    objectId: row.objectId,
    processedImageId: row.processedImageId,
    blocks,
    imageSize: row.imageSize === 'full' ? 'full' : 'screen',
    title: row.title ?? '',
    note: row.note,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    views: row.views,
    lastViewedAt: row.lastViewedAt,
  };
}

export interface CreateShareInput {
  /** An image share: the image and its object. */
  objectId?: string;
  processedImageId?: string;
  /** An album share, instead of an image. */
  albumId?: string;
  blocks: ShareBlock[];
  imageSize: ShareImageSize;
  /** The page's title; empty or absent for the image's own title. */
  title?: string;
  note?: string;
  /** Null for a link that never expires. */
  expiresInDays?: number | null;
}

/** Create a share. The token is returned here and by `shareToken` later, never stored in the clear. */
export function createShare(input: CreateShareInput, now = new Date()): { share: Share; token: string } {
  const id = crypto.randomUUID();
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = input.expiresInDays ? new Date(now.getTime() + input.expiresInDays * 86_400_000).toISOString() : null;
  const blocks = SHARE_BLOCKS.filter(b => input.blocks.includes(b));
  const album = input.albumId ?? null;
  stmts.insert.run(
    id, hashShareToken(token), encrypt(token), album ? 'album' : 'image',
    album ? '' : input.objectId ?? '', album ? '' : input.processedImageId ?? '', album,
    JSON.stringify(blocks), input.imageSize, (input.title ?? '').trim().slice(0, 200), (input.note ?? '').slice(0, 2000), now.toISOString(), expiresAt,
  );
  const row = stmts.byId.get(id);
  if (!row) throw new Error('share was not stored');
  return { share: fromRow(row), token };
}

export function listShares(): Share[] {
  return stmts.all.all().map(fromRow);
}

export function getShare(id: string): Share | null {
  const row = stmts.byId.get(id);
  return row ? fromRow(row) : null;
}

/** The share's token, for the owner to copy the link again. Null when it cannot be unsealed (another data key). */
export function shareToken(id: string): string | null {
  const row = stmts.byId.get(id);
  if (!row) return null;
  try { return decrypt(row.tokenSealed); } catch { return null; }
}

export function revokeShare(id: string, now = new Date()): boolean {
  return stmts.revoke.run(now.toISOString(), id).changes > 0;
}

export function deleteShare(id: string): boolean {
  return stmts.remove.run(id).changes > 0;
}

/** The live share a visitor's token opens, or null: unknown, revoked and expired all look the same from outside. */
export function resolveShareToken(token: string, now = new Date()): Share | null {
  if (!TOKEN_SHAPE.test(token)) return null;
  const row = stmts.byHash.get(hashShareToken(token));
  if (!row || row.revokedAt) return null;
  if (row.expiresAt && Date.parse(row.expiresAt) <= now.getTime()) return null;
  return fromRow(row);
}

export function countShareView(id: string, now = new Date()): void {
  stmts.view.run(now.toISOString(), id);
}
