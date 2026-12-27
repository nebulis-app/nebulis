/**
 * Account recovery CLI, baked into the server binary.
 *
 * Someone with OS access to the machine runs the Nebulis server executable with
 * a flag; there is deliberately no web path for this (a forgotten-password reset
 * over the web would be a way in for anyone who can reach the server). Editing
 * the local SQLite database directly requires being on the box.
 *
 *   nebulis --list-users
 *   nebulis --reset-password <username> [newPassword]
 *
 * This module is imported FIRST in index.ts so it runs and exits before normal
 * boot, and before paths.ts/db.ts create or open the database. For that reason
 * it must not import paths.ts, db.ts, or logger.ts (paths.ts would mkdir a stray
 * data dir; db.ts would open the DB at a path we haven't resolved yet). It
 * resolves the data directory the same way paths.ts does for an installed app.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';

interface UserRow {
  id: string;
  username: string;
  role: string;
  displayName: string;
}

const argv = process.argv.slice(2);
const isRecovery = argv.some(a =>
  a === '--reset-password' || a === 'reset-password' || a === '--list-users' || a === 'list-users',
);

if (isRecovery) {
  try {
    runRecovery();
    process.exit(0);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`\n  Error: ${message}\n`);
    if (/readonly database|SQLITE_READONLY|SQLITE_CANTOPEN|EACCES|EPERM/i.test(message)) {
      console.error(
        process.platform === 'win32'
          ? '  Nebulis cannot write to its database from this window. Close it, then open\n'
            + '  Command Prompt with "Run as administrator" and run the command again.\n'
          : '  Nebulis cannot write to its database as this user. Run the command with sudo,\n'
            + '  or as the user that runs the Nebulis service.\n',
      );
    }
    process.exit(1);
  }
}

/** Mirror of paths.ts for an installed app, plus the macOS install location. */
function resolveDataDir(): string {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  if (fs.existsSync('/app/data')) return '/app/data';
  if (process.platform === 'win32') {
    return path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Nebulis', 'data');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Nebulis');
  }
  return path.join(process.cwd(), 'data');
}

function runRecovery(): void {
  const dbPath = path.join(resolveDataDir(), 'nebulis.db');
  console.log('\n  Nebulis account recovery');
  console.log(`  Database: ${dbPath}\n`);

  if (!fs.existsSync(dbPath)) {
    throw new Error(
      'No database found there. If your data lives elsewhere, set DATA_DIR, e.g.\n'
      + '    DATA_DIR=/path/to/data nebulis --list-users',
    );
  }

  // A pkg-bundled exe cannot load the native binding from its snapshot, so use
  // the copy next to the exe, exactly as db.ts does.
  const nativeBinding = 'pkg' in process
    ? path.join(path.dirname(process.execPath), 'better_sqlite3.node')
    : undefined;
  const db = new Database(dbPath, nativeBinding ? { nativeBinding } : undefined);
  db.pragma('busy_timeout = 5000'); // tolerate a running service briefly holding the DB
  try {
    if (argv.includes('--list-users') || argv.includes('list-users')) {
      printUsers(db);
      return;
    }

    const flagIdx = argv.findIndex(a => a === '--reset-password' || a === 'reset-password');
    const username = argv[flagIdx + 1];
    const provided = argv[flagIdx + 2];

    if (!username || username.startsWith('--')) {
      printUsers(db);
      throw new Error('Usage: nebulis --reset-password <username> [newPassword]');
    }

    const user = db
      .prepare<[string], UserRow>('SELECT id, username, role, displayName FROM users WHERE username = ? COLLATE NOCASE')
      .get(username);
    if (!user) {
      printUsers(db);
      throw new Error(`No account named "${username}".`);
    }

    const newPassword = provided && !provided.startsWith('--')
      ? provided
      : crypto.randomBytes(9).toString('base64url'); // ~12 readable chars
    const passwordHash = bcrypt.hashSync(newPassword, 12); // matches server/lib/auth.ts
    lockOutAndSetPassword(db, user.id, passwordHash);

    console.log(`  Password reset for "${user.username}" (${user.role}).`);
    console.log('  Signed out everywhere. Linked single sign-on accounts and API keys were removed.');
    if (provided) {
      console.log('  The password you supplied is now active.\n');
    } else {
      console.log(`\n    New password:  ${newPassword}\n`);
      console.log('  Log in with that. An administrator can set a new one under Settings > Account > Users.\n');
    }
  } finally {
    db.close();
  }
}

/**
 * The same lock-out as a reset from the web (lib/auth.ts updateUserPassword plus the device revoke in routes/auth.ts),
 * written out here because this module cannot import db.ts. A database from before one of these tables simply lacks it. An
 * account single sign-on created ('!oidc') is getting its first password, so it keeps its link and keys.
 */
function lockOutAndSetPassword(db: Database.Database, userId: string, passwordHash: string): void {
  const has = (table: string): boolean =>
    db.prepare<[string], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
  const userColumns = db.prepare<[], { name: string }>('PRAGMA table_info(users)').all().map((c) => c.name);
  const now = Date.now();

  db.transaction(() => {
    const before = db.prepare<[string], { passwordHash: string }>('SELECT passwordHash FROM users WHERE id = ?').get(userId);
    db.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').run(passwordHash, userId);
    if (userColumns.includes('tokenVersion')) db.prepare('UPDATE users SET tokenVersion = tokenVersion + 1 WHERE id = ?').run(userId);
    if (has('connectedDevices')) db.prepare('UPDATE connectedDevices SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL').run(now, userId);
    if (before?.passwordHash === '!oidc') return;
    if (has('userApiKeys')) db.prepare('UPDATE userApiKeys SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL').run(now, userId);
    if (has('userIdentities')) {
      if (has('userIdentityBlocks')) {
        db.prepare(
          'INSERT OR REPLACE INTO userIdentityBlocks (issuer, subject, userId, createdAt) SELECT issuer, subject, userId, ? FROM userIdentities WHERE userId = ?',
        ).run(now, userId);
      }
      db.prepare('DELETE FROM userIdentities WHERE userId = ?').run(userId);
    }
  })();
}

function printUsers(db: Database.Database): void {
  const rows = db
    .prepare<[], UserRow>('SELECT id, username, role, displayName FROM users ORDER BY role, username')
    .all();
  if (rows.length === 0) {
    console.log('  No accounts exist yet. Open the web UI to create the first one.\n');
    return;
  }
  console.log('  Accounts:');
  for (const r of rows) {
    const display = r.displayName && r.displayName !== r.username ? `  "${r.displayName}"` : '';
    console.log(`    - ${r.username}  (${r.role})${display}`);
  }
  console.log('');
}
