/**
 * User authentication — JWT-based.
 * Users stored in SQLite. Passwords hashed with bcrypt.
 */
import fs from 'fs';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomBytes, randomUUID, createHash } from 'crypto';
import { DATA_DIR } from './paths.js';
import path from 'path';
import db from './db.js';
import { removeAllIdentities } from './oidc/identities.js';
import { getAppVersion } from './appVersion.js';
import { setLastSeenVersion } from './userPreferences.js';
import { isRecord } from './typeGuards.js';
import { USER_ROLES, type UserRole } from './types/userRole.js';

function loadJwtSecret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;

  const secretPath = path.join(DATA_DIR, '.jwt-secret');
  if (fs.existsSync(secretPath)) {
    return fs.readFileSync(secretPath, 'utf8').trim();
  }

  const generated = randomBytes(32).toString('base64');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(secretPath, generated, { mode: 0o600 });
  return generated;
}

const JWT_SECRET = loadJwtSecret();

const TOKEN_EXPIRY = '30d';

export { USER_ROLES, type UserRole } from './types/userRole.js';

function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && USER_ROLES.some((entry) => entry === value);
}

export interface User {
  id: string;
  username: string;
  email: string;
  passwordHash: string;
  displayName: string;
  createdAt: string;
  role: UserRole;
  tokenVersion: number;
}

export interface AuthToken {
  token: string;
  expiresIn: string;
  user: { id: string; username: string; displayName: string; role: UserRole };
}

type PublicUser = Omit<User, 'passwordHash'>;
interface CountRow { c: number }

export interface UserApiKeySummary {
  id: string;
  userId: string;
  /** First characters of the key, safe to display (`neb-1a2b3c…`). */
  keyPrefix: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface UserApiKeyWithOwner extends UserApiKeySummary {
  /** Null when the owning account no longer exists. */
  ownerUsername: string | null;
  ownerDisplayName: string | null;
}

/** Keys a user may hold at once. */
export const MAX_API_KEYS_PER_USER = 5;
export const API_KEY_PREFIX = 'neb-';

// Typed prepared statements — shapes propagate to `.get()` / `.all()`.
// SQL trust boundary: column types are enforced by the users CREATE TABLE in db.ts.
const stmts = {
  getById: db.prepare<[string], User>('SELECT * FROM users WHERE id = ?'),
  getByUsername: db.prepare<[string], User>('SELECT * FROM users WHERE username = ? COLLATE NOCASE'),
  getByEmail: db.prepare<[string], User>('SELECT * FROM users WHERE email = ? COLLATE NOCASE'),
  getAllByEmail: db.prepare<[string], User>('SELECT * FROM users WHERE email = ? COLLATE NOCASE'),
  getAll: db.prepare<[], PublicUser>('SELECT id, username, email, displayName, createdAt, role FROM users'),
  count: db.prepare<[], CountRow>('SELECT COUNT(*) as c FROM users'),
  insert: db.prepare(
    'INSERT INTO users (id, username, email, passwordHash, displayName, createdAt, role) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ),
  delete: db.prepare('DELETE FROM users WHERE id = ?'),
  updatePassword: db.prepare('UPDATE users SET passwordHash = ? WHERE id = ?'),
  updateRole: db.prepare("UPDATE users SET role = ? WHERE id = ?"),
  updateProfile: db.prepare('UPDATE users SET displayName = ?, email = ? WHERE id = ?'),
  bumpTokenVersion: db.prepare('UPDATE users SET tokenVersion = tokenVersion + 1 WHERE id = ?'),
  getTokenVersion: db.prepare<[string], { tokenVersion: number }>('SELECT tokenVersion FROM users WHERE id = ?'),
  insertApiKey: db.prepare(
    'INSERT INTO userApiKeys (id, userId, keyHash, keyPrefix, name, createdAt, lastUsedAt, revokedAt) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)'
  ),
  getApiKeyByHash: db.prepare<[string], { id: string; userId: string; username: string; role: UserRole; lastUsedAt: number | null }>(
    `SELECT k.id, k.userId, u.username, u.role, k.lastUsedAt
       FROM userApiKeys k JOIN users u ON u.id = k.userId
      WHERE k.keyHash = ? AND k.revokedAt IS NULL`
  ),
  getUserApiKeys: db.prepare<[string], UserApiKeySummary>(
    `SELECT id, userId, keyPrefix, name, createdAt, lastUsedAt
       FROM userApiKeys WHERE userId = ? AND revokedAt IS NULL
      ORDER BY createdAt DESC, id DESC`
  ),
  getAllApiKeys: db.prepare<[], UserApiKeyWithOwner>(
    `SELECT k.id, k.userId, k.keyPrefix, k.name, k.createdAt, k.lastUsedAt,
            u.username AS ownerUsername, u.displayName AS ownerDisplayName
       FROM userApiKeys k LEFT JOIN users u ON u.id = k.userId
      WHERE k.revokedAt IS NULL
      ORDER BY k.createdAt DESC, k.id DESC`
  ),
  revokeApiKeyForUser: db.prepare('UPDATE userApiKeys SET revokedAt = ? WHERE id = ? AND userId = ? AND revokedAt IS NULL'),
  revokeApiKeyAny: db.prepare('UPDATE userApiKeys SET revokedAt = ? WHERE id = ? AND revokedAt IS NULL'),
  deleteApiKeysForUser: db.prepare('DELETE FROM userApiKeys WHERE userId = ?'),
  touchApiKey: db.prepare('UPDATE userApiKeys SET lastUsedAt = ? WHERE id = ?'),
  revokeAllApiKeys: db.prepare('UPDATE userApiKeys SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL'),
  otherPasswordAdmins: db.prepare<[string, string], CountRow>(
    "SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND id != ? AND passwordHash != ?",
  ),
};

export async function registerUser(
  username: string,
  password: string,
  displayName?: string,
  email?: string,
  role: UserRole = 'admin',
): Promise<AuthToken> {
  // Validate
  if (!username || username.length < 3) {
    throw new Error('Username must be at least 3 characters');
  }
  if (!password || password.length < 6) {
    throw new Error('Password must be at least 6 characters');
  }
  if (stmts.getByUsername.get(username)) {
    throw new Error('Username already exists');
  }
  const normalizedEmail = normalizeEmail(email);
  if (normalizedEmail && stmts.getByEmail.get(normalizedEmail)) {
    throw new Error('Email already in use');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const user: User = {
    id: randomUUID(),
    username: username.toLowerCase(),
    email: normalizedEmail,
    passwordHash,
    displayName: displayName || username,
    createdAt: new Date().toISOString(),
    role,
    tokenVersion: 0,
  };

  stmts.insert.run(user.id, user.username, user.email, user.passwordHash, user.displayName, user.createdAt, user.role);
  markReleaseNotesRead(user.id);

  return issueLoginToken(user);
}

/** A new account starts with the running version marked as read: What's New is for updates, not for the day someone signs up. */
function markReleaseNotesRead(userId: string): void {
  setLastSeenVersion(userId, getAppVersion());
}

/** Stored as the password hash of an account made by single sign-on. bcrypt never produces it, and loginUser rejects it. */
export const OIDC_PASSWORD_SENTINEL = '!oidc';

/** Lowercase, `[a-z0-9._-]`, at least 3 characters, unique (suffix `-2`, `-3`, ...). */
function uniqueUsernameFrom(raw: string): string {
  let baseName = raw.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 32);
  if (baseName === '') baseName = 'user';
  while (baseName.length < 3) baseName += '0';
  let candidate = baseName;
  for (let n = 2; stmts.getByUsername.get(candidate); n++) candidate = `${baseName}-${n}`;
  return candidate;
}

/**
 * True when removing this administrator (deleting or demoting) would leave none who can sign in with a password, so a
 * provider outage would lock everyone out of administration.
 */
export function isOnlyPasswordAdmin(userId: string): boolean {
  const user = stmts.getById.get(userId);
  if (!user || user.role !== 'admin' || user.passwordHash === OIDC_PASSWORD_SENTINEL) return false;
  return (stmts.otherPasswordAdmins.get(userId, OIDC_PASSWORD_SENTINEL)?.c ?? 0) === 0;
}

/**
 * Creates the account for a first single sign-on. It has no password (the sentinel); an admin can set one later. The email
 * claim is kept only when the provider says it is verified (an unchecked address would let anyone claim someone else's) and
 * no other account uses it, since emails are unique across accounts.
 */
export function createOidcUser(
  claims: { preferredUsername?: string; email?: string; emailVerified?: boolean; name?: string },
  role: UserRole,
): User {
  const email = claims.emailVerified === true ? normalizeEmail(claims.email) : '';
  // An unverified address may still suggest a username; it just is not stored as the account's email.
  const offered = normalizeEmail(claims.email);
  const source = claims.preferredUsername || (offered.includes('@') ? offered.split('@')[0] : '') || 'user';
  const username = uniqueUsernameFrom(source);
  const user: User = {
    id: randomUUID(),
    username,
    email: email && !stmts.getByEmail.get(email) ? email : '',
    passwordHash: OIDC_PASSWORD_SENTINEL,
    displayName: (claims.name ?? '').trim().slice(0, 80) || username,
    createdAt: new Date().toISOString(),
    role,
    tokenVersion: 0,
  };
  stmts.insert.run(user.id, user.username, user.email, user.passwordHash, user.displayName, user.createdAt, user.role);
  markReleaseNotesRead(user.id);
  return user;
}

export async function loginUser(username: string, password: string): Promise<AuthToken> {
  const user = stmts.getByUsername.get(username);

  // An account made by single sign-on has no password until an admin sets one. Reject before bcrypt so the sentinel can
  // never be "guessed" and so the timing matches an unknown user closely enough not to matter.
  if (!user || user.passwordHash === OIDC_PASSWORD_SENTINEL) {
    throw new Error('Invalid username or password');
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw new Error('Invalid username or password');
  }

  return issueLoginToken(user);
}

function isJwtPayload(value: unknown): value is { userId: string; username: string; role?: string; jti?: string; tokenVersion?: number } {
  return isRecord(value) && typeof value.userId === 'string' && typeof value.username === 'string';
}

const sessionStmts = {
  end: db.prepare<[string, number]>('INSERT OR IGNORE INTO endedSessions (id, expiresAt) VALUES (?, ?)'),
  isEnded: db.prepare<[string], { id: string }>('SELECT id FROM endedSessions WHERE id = ?'),
  sweep: db.prepare<[number]>('DELETE FROM endedSessions WHERE expiresAt < ?'),
};

/** What `endedSessions` knows a login token by. */
const sessionIdOf = (token: string, payload: object): string =>
  'sid' in payload && typeof payload.sid === 'string' ? payload.sid : createHash('sha256').update(token).digest('hex');

/**
 * Signs a login token out, so a copy of it stops working too. A device token is left alone: it is ended by disconnecting the
 * device. A token that does not verify has nothing to end.
 */
export function endSession(token: string): void {
  let payload: unknown;
  try { payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }); } catch { return; }
  if (!isJwtPayload(payload) || payload.jti) return;
  const now = Date.now();
  const expiresAt = 'exp' in payload && typeof payload.exp === 'number' ? payload.exp * 1000 : now + 30 * 24 * 60 * 60 * 1000;
  sessionStmts.sweep.run(now);
  sessionStmts.end.run(sessionIdOf(token, payload), expiresAt);
}

export function verifyToken(token: string): { userId: string; username: string; role: UserRole; jti?: string; tokenVersion?: number } {
  try {
    const payload: unknown = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (!isJwtPayload(payload)) {
      throw new Error('Token payload missing userId/username');
    }
    if (!payload.jti && sessionStmts.isEnded.get(sessionIdOf(token, payload))) throw new Error('Signed out');
    // Fail closed: an unrecognized/missing role claim gets the least-privileged
    // role, not admin. Every token this server issues (auth.ts:157,213) sets
    // `role` explicitly from the user row, so this branch only fires for a
    // malformed or forward-incompatible payload.
    const role: UserRole = isUserRole(payload.role) ? payload.role : 'viewer';
    return {
      userId: payload.userId,
      username: payload.username,
      role,
      jti: typeof payload.jti === 'string' ? payload.jti : undefined,
      tokenVersion: typeof payload.tokenVersion === 'number' ? payload.tokenVersion : undefined,
    };
  } catch {
    throw new Error('Invalid or expired token');
  }
}

/**
 * Issue a long-lived JWT scoped to a specific device. The `jti` claim ties
 * the token to a row in `connectedDevices` so users can revoke individual
 * devices from Settings without invalidating their other sessions.
 */
export function generateDeviceToken(user: User, deviceId: string): string {
  return jwt.sign(
    { userId: user.id, username: user.username, role: user.role, jti: deviceId },
    JWT_SECRET,
    { expiresIn: TOKEN_EXPIRY }
  );
}

export function getUserById(userId: string): User | undefined {
  return stmts.getById.get(userId);
}

export function getUserCount(): number {
  const row = stmts.count.get();
  return row?.c ?? 0;
}

export function getAllUsers(): Array<Omit<User, 'passwordHash'>> {
  return stmts.getAll.all();
}

export function deleteUser(userId: string): boolean {
  // A deleted user's keys must stop working at once; the userApiKeys join would
  // already reject them, but dropping the rows keeps the table honest.
  return db.transaction(() => {
    stmts.deleteApiKeysForUser.run(userId);
    // Blocked, not just removed: otherwise account creation would bring the deleted person straight back.
    removeAllIdentities(userId);
    return stmts.delete.run(userId).changes > 0;
  })();
}

export async function updateUserPassword(userId: string, newPassword: string): Promise<boolean> {
  if (!newPassword || newPassword.length < 6) {
    throw new Error('Password must be at least 6 characters');
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  // Bump tokenVersion atomically with the password change so any existing login
  // tokens for this user are rejected by the auth middleware immediately.
  const tx = db.transaction(() => {
    // A reset is how an admin shuts someone out, so the other ways in go too. A single sign-on account getting its first
    // password is not a reset: its link is how it has been signing in all along.
    const before = stmts.getById.get(userId);
    if (before && before.passwordHash !== OIDC_PASSWORD_SENTINEL) {
      removeAllIdentities(userId);
      stmts.revokeAllApiKeys.run(Date.now(), userId);
    }
    const r = stmts.updatePassword.run(passwordHash, userId);
    stmts.bumpTokenVersion.run(userId);
    return r;
  });
  const result = tx();
  return result.changes > 0;
}

export function updateUserRole(userId: string, role: UserRole): boolean {
  const result = stmts.updateRole.run(role, userId);
  return result.changes > 0;
}

export function updateUserProfile(userId: string, displayName: string, email: string): boolean {
  const normalizedEmail = normalizeEmail(email);
  const holder = normalizedEmail ? stmts.getByEmail.get(normalizedEmail) : undefined;
  if (holder && holder.id !== userId) throw new Error('Email already in use');
  const result = stmts.updateProfile.run(displayName, normalizedEmail, userId);
  return result.changes > 0;
}

/** Trimmed and lower case; the form every stored email takes. */
export function normalizeEmail(email: string | undefined | null): string {
  return (email ?? '').trim().toLowerCase();
}

/** Every account with this email (case-insensitive). More than one only in old data from before emails were unique. */
export function findUsersByEmail(email: string): User[] {
  const normalized = normalizeEmail(email);
  return normalized ? stmts.getAllByEmail.all(normalized) : [];
}

export function getUserTokenVersion(userId: string): number | undefined {
  return stmts.getTokenVersion.get(userId)?.tokenVersion;
}

/** The login JWT every sign-in path issues (password, first registration, single sign-on). */
export function issueLoginToken(user: User): AuthToken {
  const token = jwt.sign(
    // `sid` names this one sign-in, so signing out ends it and no other.
    { userId: user.id, username: user.username, role: user.role, tokenVersion: user.tokenVersion, sid: randomUUID() },
    JWT_SECRET,
    { expiresIn: TOKEN_EXPIRY }
  );

  return {
    token,
    expiresIn: TOKEN_EXPIRY,
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
    },
  };
}

// ─── Personal API keys ──────────────────────────────────────────────────────

const hashApiKey = (key: string): string => createHash('sha256').update(key).digest('hex');

/** `lastUsedAt` is only rewritten when it is older than this, so a busy plugin does not write per request. */
const LAST_USED_GRANULARITY_MS = 60_000;

/**
 * Creates a key for `userId`. The raw key is returned once and never stored (only its SHA-256).
 * The per-user cap is enforced here so no caller can bypass it.
 * @throws if the user is unknown or already holds {@link MAX_API_KEYS_PER_USER} keys.
 */
export function createApiKeyForUser(
  userId: string,
  name: string,
): { id: string; apiKey: string; keyPrefix: string; name: string } {
  if (!getUserById(userId)) throw new Error('User not found');
  if (stmts.getUserApiKeys.all(userId).length >= MAX_API_KEYS_PER_USER) {
    throw new Error(`Limit of ${MAX_API_KEYS_PER_USER} API keys reached`);
  }
  const id = `key_${randomUUID()}`;
  const apiKey = `${API_KEY_PREFIX}${randomBytes(24).toString('hex')}`;
  const keyPrefix = `${apiKey.slice(0, 10)}…`;
  const label = name.trim().slice(0, 50) || 'API key';
  stmts.insertApiKey.run(id, userId, hashApiKey(apiKey), keyPrefix, label, Date.now());
  return { id, apiKey, keyPrefix, name: label };
}

export function getUserApiKeys(userId: string): UserApiKeySummary[] {
  return stmts.getUserApiKeys.all(userId);
}

/** Every active key with its owner, for the admin view. */
export function getAllApiKeys(): UserApiKeyWithOwner[] {
  return stmts.getAllApiKeys.all();
}

/** Revokes a key. With `asAdmin` the owner check is skipped. Returns false when no active key matched. */
export function revokeApiKey(keyId: string, actingUserId: string, asAdmin: boolean): boolean {
  const res = asAdmin
    ? stmts.revokeApiKeyAny.run(Date.now(), keyId)
    : stmts.revokeApiKeyForUser.run(Date.now(), keyId, actingUserId);
  return res.changes > 0;
}

/**
 * Resolves a personal API key to its owner. Returns null for anything that is not an active
 * `neb-` key. The role is the owner's current role, so demoting a user demotes their keys.
 * The legacy global key (`appSettings.apiKey`) is deliberately not handled here.
 */
export function verifyApiKey(key: string): { userId: string; username: string; role: UserRole } | null {
  if (typeof key !== 'string' || !key.startsWith(API_KEY_PREFIX)) return null;
  const match = stmts.getApiKeyByHash.get(hashApiKey(key));
  if (!match) return null;
  const now = Date.now();
  if (match.lastUsedAt === null || now - match.lastUsedAt > LAST_USED_GRANULARITY_MS) {
    try { stmts.touchApiKey.run(now, match.id); } catch { /* usage stamp is best effort */ }
  }
  return { userId: match.userId, username: match.username, role: match.role };
}
