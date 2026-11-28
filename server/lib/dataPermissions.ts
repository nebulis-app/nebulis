import fs from 'node:fs';
import path from 'node:path';

/**
 * Files in DATA_DIR that only the account running Nebulis should read.
 *
 * `loadJwtSecret()` and the data key apply mode 0600 only when they create the file, and SQLite creates
 * the database with the process umask (usually 0644), so an install that predates the rule, or one
 * created under a loose umask, leaves another local account able to read the signing secret and every
 * password hash and then mint an admin token. SQLite gives the -wal and -shm files the main file's
 * mode, so fixing the database file fixes them for good.
 */
const PRIVATE_FILES = ['.jwt-secret', '.data-key', 'nebulis.db', 'nebulis.db-wal', 'nebulis.db-shm'] as const;

/** Database snapshots in `backups/` hold the same data as the live database. */
function backupDatabases(dataDir: string): string[] {
  const dir = path.join(dataDir, 'backups');
  try {
    return fs.readdirSync(dir).filter(n => n.endsWith('.db')).map(n => path.join(dir, n));
  } catch {
    return [];
  }
}

/**
 * Set mode 0600 on every private file that exists and is looser. Returns the paths it changed.
 * Skipped on Windows, where chmod does not map to the account ACLs. A file the process does not own
 * cannot be changed and is left alone.
 */
export function tightenDataPermissions(dataDir: string, platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'win32') return [];
  const changed: string[] = [];
  const candidates = [...PRIVATE_FILES.map(n => path.join(dataDir, n)), ...backupDatabases(dataDir)];
  for (const file of candidates) {
    try {
      const mode = fs.statSync(file).mode & 0o777;
      if ((mode & 0o077) === 0) continue;
      fs.chmodSync(file, 0o600);
      changed.push(file);
    } catch {
      // Missing, or not ours to change.
    }
  }
  return changed;
}
