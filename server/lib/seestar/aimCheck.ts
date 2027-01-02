/**
 * Whether the mount's reported position was ever confirmed. After a go to that failed (no plate solve, a refusal part way) the mount
 * still reports a position, often the target's own, and the page said "Pointing at M42, 0.0 arcmin off" under "Command failed".
 */
import { angularSeparationDeg } from '../annotate/wcs.js';

export interface AimAttempt { failed: boolean; endedAtMs: number }
export interface AimPosition { raDeg: number; decDeg: number }

/** Further than this from where it was first seen after the failure, and the mount has been moved since. */
const MOVED_DEG = 0.25;
const seen = new Map<string, { endedAtMs: number; position: AimPosition | null }>();

/** True while the newest attempt failed and the mount has not moved since. */
export function aimUnconfirmed(id: string, attempts: AimAttempt[], position: AimPosition | null): boolean {
  const latest = attempts.reduce<AimAttempt | null>((best, a) => (!best || a.endedAtMs > best.endedAtMs ? a : best), null);
  if (!latest?.failed || !position) return false;
  let record = seen.get(id);
  if (record?.endedAtMs !== latest.endedAtMs) {
    record = { endedAtMs: latest.endedAtMs, position };
    seen.set(id, record);
  }
  if (!record.position) return false;
  if (angularSeparationDeg(record.position.raDeg, record.position.decDeg, position.raDeg, position.decDeg) <= MOVED_DEG) return true;
  record.position = null;
  return false;
}

/** For tests. */
export function resetAimCheck(): void {
  seen.clear();
}
