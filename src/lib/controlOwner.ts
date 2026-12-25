/**
 * Whose data is on the control page. A picture, a chart of star sizes and the mount each change at their own moment, so right after a go to
 * or a stop the page holds the last target's picture beside the next target's name. These say which session a thing belongs to, from its
 * own time, and say nothing when that cannot be told. Pure, so they are tested on their own.
 */
import type { NativeImagingState, NowImaging } from './api/seestarControl';

/** A picture is drawn a moment after the run's last frame. */
const AFTER_END_MS = 2 * 60_000;
/** The picture and the newest frame on the share are of one session when they are this close. */
const SAME_SESSION_MS = 5 * 60_000;

interface PictureFacts {
  /** When the picture last changed (ISO), or null when the telescope did not say. */
  imageAt: string | null;
  /** It is changing now. */
  live: boolean;
  /** The telescope is imaging, by any route. */
  imaging: boolean;
  run: Pick<NativeImagingState, 'running' | 'target' | 'startedAt' | 'endedAt'> | null | undefined;
  target: { targetName: string | null; objectId: string | null; session: Pick<NonNullable<NowImaging['session']>, 'lastFrameAt'> | null } | null | undefined;
  /** What the telescope points at, or was sent to. */
  pointing: string | null;
}

/** The target the picture on screen is of, or null when it cannot be told: no name is better than the next target's. */
export function pictureName({ imageAt, live, imaging, run, target, pointing }: PictureFacts): string | null {
  if (imageAt === null) return null;
  const at = Date.parse(imageAt);
  if (run?.startedAt && at >= Date.parse(run.startedAt) && (run.running || (run.endedAt !== null && at <= Date.parse(run.endedAt) + AFTER_END_MS))) {
    return run.target ?? (run.running ? pointing : null);
  }
  if (target?.session && Math.abs(Date.parse(target.session.lastFrameAt) - at) <= SAME_SESSION_MS) return target.targetName ?? target.objectId;
  return live && imaging ? pointing : null;
}

const CATALOG_ID = /^(M|NGC|IC|SH2|C|ABELL|B|LDN|VDB)\d+$/;
const compact = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Two designations that are both catalog ids and differ. A folder named in words cannot be compared, so it counts as the same. */
export function differentObjects(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const [x, y] = [compact(a), compact(b)];
  return CATALOG_ID.test(x) && CATALOG_ID.test(y) && x !== y;
}

/** Whether the measured frames are the running run's. For the first minute or two they are still the last target's. */
export function healthIsOfRun(
  health: { target: string | null; frames: Array<{ at: string }> },
  run: { target: string | null; startedAt: string | null } | null,
): boolean {
  if (!run) return true;
  if (differentObjects(health.target, run.target)) return false;
  if (health.target && run.target && compact(health.target) === compact(run.target)) return true;
  const newest = health.frames[health.frames.length - 1];
  return !run.startedAt || !newest || Date.parse(newest.at) >= Date.parse(run.startedAt);
}
