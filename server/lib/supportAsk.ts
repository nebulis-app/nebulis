/**
 * When the "Enjoying Nebulis?" ask may appear by itself: once per person, after they have had time to find out whether
 * they enjoy it. It is always in the profile menu for anyone who wants it sooner.
 */
import db from './db.js';
import { getSupportAskSeenAt } from './userPreferences.js';

export const SUPPORT_ASK_MIN_DAYS = 14;
export const SUPPORT_ASK_MIN_NIGHTS = 10;

const createdAtStmt = db.prepare<[string], { createdAt: string }>('SELECT createdAt FROM users WHERE id = ?');
const nightsStmt = db.prepare<[], { nights: number }>('SELECT COUNT(DISTINCT date) AS nights FROM librarySessions');

/** Nobody is asked without an account: there is then no date they started on. */
export function isSupportAskDue(userId: string, now: Date = new Date()): boolean {
  if (getSupportAskSeenAt(userId) !== null) return false;
  const createdAt = Date.parse(createdAtStmt.get(userId)?.createdAt ?? '');
  if (!Number.isFinite(createdAt)) return false;
  if (now.getTime() - createdAt < SUPPORT_ASK_MIN_DAYS * 86_400_000) return false;
  return (nightsStmt.get()?.nights ?? 0) >= SUPPORT_ASK_MIN_NIGHTS;
}
