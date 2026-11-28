/**
 * One email per account, enforced by the database. Accounts with no email (empty string) are exempt, and any number of them
 * may exist. Case is ignored, matching the column's collation.
 *
 * An install that already has two accounts with the same email must still start, so when duplicates exist the index is left
 * out and the count is returned for a warning. The application code (registerUser, updateUserProfile) still refuses new
 * duplicates, and single sign-on refuses to match an email that more than one account has. An admin fixes the duplicates in
 * Settings -> Account -> Users; the index is then created on the next start.
 */
import type Database from 'better-sqlite3';

export function ensureUniqueEmailIndex(db: Database.Database): { created: boolean; duplicates: number } {
  const row = db
    .prepare<[], { n: number }>(
      "SELECT COUNT(*) AS n FROM (SELECT 1 FROM users WHERE email != '' GROUP BY email COLLATE NOCASE HAVING COUNT(*) > 1)",
    )
    .get();
  const duplicates = row?.n ?? 0;
  if (duplicates > 0) return { created: false, duplicates };
  db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(email COLLATE NOCASE) WHERE email != ''").run();
  return { created: true, duplicates: 0 };
}
