/**
 * What the library knows about a logged session: the sub-frames of its object that were taken inside the session's time window. A telescope
 * plan runs on the telescope, so Nebulis never sees its exposure or stack counters, but the frames themselves are in the library once the
 * object is synced, with their time in the file name and their exposure in the header. This works the frame count and exposure out from them.
 *
 * Pure: the caller reads the rows (`libraryFiles` with the header cache) and says which time zone the file names' clock is in.
 */
import { zonedDateTimeToUtc } from '../timezone.js';

/** One sub-frame as the library holds it: the date and time in its name (the telescope's local clock), and the exposure if its header was read. */
export interface SubFrameRow {
  captureDate: string | null;
  captureTime: string | null;
  fileName: string;
  exposureSec: number | null;
}

/** A frame that opens or closes a session can be stamped a little outside it. */
export const SLACK_S = 60;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(\d{2})(\d{2})(\d{2})$/;
/** "Light_NGC4236_30.0s_IRCUT_..." carries the exposure in seconds. */
const NAME_EXPOSURE = /_(\d+(?:\.\d+)?)s_/;

/**
 * When a file was taken, as one UTC instant, or null when its name carries no readable stamp.
 *
 * Every row's `captureDate` is the raw date on the file. Linked-folder rows used to store the observing
 * night instead (rolled back for a frame shot after midnight), which left this reader guessing whether a
 * stored date was a night or a raw date and counting the frame if EITHER reading fell in the window. One
 * of those two readings was always a phantom instant 24 hours off the real capture — close enough to the
 * same wall-clock time that it landed inside the previous night's session of the same object and inflated
 * its frame count. The scan now stores the raw date like every other import path, so there is exactly one
 * reading and it is the real one (libraryFiles.sessionDateForRow rolls it to the night where needed).
 */
function takenAt(row: SubFrameRow, timeZone: string | null): number | null {
  if (row.captureDate === null || row.captureTime === null || !DATE.test(row.captureDate)) return null;
  const parts = TIME.exec(row.captureTime);
  if (!parts) return null;
  const time = { hour: Number(parts[1]), minute: Number(parts[2]), second: Number(parts[3]) };
  return zonedDateTimeToUtc(row.captureDate, time, timeZone).getTime();
}

/** The most common value, ties going to the smaller. Null for none. */
function mostCommon(values: number[]): number | null {
  if (values.length === 0) return null;
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
}

/**
 * The sub-frame count and exposure for one finished session. Frames count when their stamp, read in `timeZone`, lies in the session's
 * window widened by a minute each side. Nothing found, or a session still running, gives nulls rather than a zero. The exposure is the
 * most common one the header cache read, else the most common one in the file names, else null.
 */
export function matchSubFrames(
  session: { startedAt: string; endedAt: string | null },
  rows: SubFrameRow[],
  timeZone: string | null,
  slackS: number = SLACK_S,
): { frames: number | null; exposureS: number | null } {
  if (session.endedAt === null) return { frames: null, exposureS: null };
  const from = Date.parse(session.startedAt) - slackS * 1000;
  const to = Date.parse(session.endedAt) + slackS * 1000;
  if (!Number.isFinite(from) || !Number.isFinite(to)) return { frames: null, exposureS: null };
  const inside = rows.filter(r => {
    const at = takenAt(r, timeZone);
    return at !== null && at >= from && at <= to;
  });
  if (inside.length === 0) return { frames: null, exposureS: null };
  const round = (n: number) => Math.round(n * 10) / 10;
  const cached = inside.map(r => r.exposureSec).filter((v): v is number => v !== null && Number.isFinite(v) && v > 0).map(round);
  const named = inside.map(r => NAME_EXPOSURE.exec(r.fileName)?.[1]).filter((v): v is string => v !== undefined).map(v => round(Number(v)));
  return { frames: inside.length, exposureS: mostCommon(cached) ?? mostCommon(named) };
}
