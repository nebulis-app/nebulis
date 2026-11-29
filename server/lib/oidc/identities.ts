/**
 * Provider identities linked to Nebulis users. A sign-in is matched on (issuer, subject) only: the email claim is stored for
 * display and never used to find an account, since on many self-hosted providers people can set their own email.
 */
import { randomUUID } from 'crypto';
import db from '../db.js';

export interface LinkedIdentity {
  id: string;
  issuer: string;
  email: string;
  createdAt: number;
  lastLoginAt: number | null;
}

const stmts = {
  find: db.prepare<[string, string], { id: string; userId: string }>(
    'SELECT id, userId FROM userIdentities WHERE issuer = ? AND subject = ?',
  ),
  insert: db.prepare(
    'INSERT INTO userIdentities (id, userId, issuer, subject, email, createdAt, lastLoginAt) VALUES (?, ?, ?, ?, ?, ?, NULL)',
  ),
  listForUser: db.prepare<[string], LinkedIdentity>(
    'SELECT id, issuer, email, createdAt, lastLoginAt FROM userIdentities WHERE userId = ? ORDER BY createdAt, id',
  ),
  deleteForUser: db.prepare('DELETE FROM userIdentities WHERE id = ? AND userId = ?'),
  hasForIssuer: db.prepare<[string, string], { one: number }>('SELECT 1 AS one FROM userIdentities WHERE userId = ? AND issuer = ? LIMIT 1'),
  touch: db.prepare('UPDATE userIdentities SET lastLoginAt = ? WHERE issuer = ? AND subject = ?'),
  block: db.prepare(
    `INSERT OR REPLACE INTO userIdentityBlocks (issuer, subject, userId, createdAt)
     SELECT issuer, subject, userId, ? FROM userIdentities WHERE userId = ? AND (? IS NULL OR id = ?)`,
  ),
  unblock: db.prepare('DELETE FROM userIdentityBlocks WHERE issuer = ? AND subject = ?'),
  blocked: db.prepare<[string, string], { one: number }>('SELECT 1 AS one FROM userIdentityBlocks WHERE issuer = ? AND subject = ?'),
  deleteAllForUser: db.prepare('DELETE FROM userIdentities WHERE userId = ?'),
};

export function findUserIdByIdentity(issuer: string, subject: string): string | undefined {
  return stmts.find.get(issuer, subject)?.userId;
}

export function linkIdentity(
  userId: string,
  issuer: string,
  subject: string,
  email: string,
): { ok: true; id: string } | { ok: false; reason: 'already_linked' } {
  return db.transaction(() => {
    const existing = stmts.find.get(issuer, subject);
    if (existing) {
      return existing.userId === userId ? { ok: true as const, id: existing.id } : { ok: false as const, reason: 'already_linked' as const };
    }
    stmts.unblock.run(issuer, subject);
    const id = randomUUID();
    stmts.insert.run(id, userId, issuer, subject, email.toLowerCase(), Date.now());
    return { ok: true as const, id };
  })();
}

export function listIdentities(userId: string): LinkedIdentity[] {
  return stmts.listForUser.all(userId);
}

/** Removes one link and keeps it removed: see {@link isIdentityBlocked}. */
export function unlinkIdentity(userId: string, identityId: string): boolean {
  return db.transaction(() => {
    stmts.block.run(Date.now(), userId, identityId, identityId);
    return stmts.deleteForUser.run(identityId, userId).changes > 0;
  })();
}

/** Removes every link an account has, the same way. Used by a password reset and by deleting the account. */
export function removeAllIdentities(userId: string): number {
  return db.transaction(() => {
    stmts.block.run(Date.now(), userId, null, null);
    return stmts.deleteAllForUser.run(userId).changes;
  })();
}

/** True when this provider identity was removed on purpose, so nothing may link it again without a signed-in person. */
export function isIdentityBlocked(issuer: string, subject: string): boolean {
  return stmts.blocked.get(issuer, subject) !== undefined;
}

export function touchIdentity(issuer: string, subject: string): void {
  stmts.touch.run(Date.now(), issuer, subject);
}

/** True when the account already has a sign-in from this provider (so a different person there must not take it by email). */
export function hasIdentityForIssuer(userId: string, issuer: string): boolean {
  return stmts.hasForIssuer.get(userId, issuer) !== undefined;
}
