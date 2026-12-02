import { fetchJSON } from './client';

/** Mirrors AutorunEventType in server/lib/asiair/logParse.ts. */
export type CaptureEventType =
  | 'target' | 'shooting' | 'light' | 'flat' | 'center' | 'center_failed'
  | 'autofocus' | 'autofocus_failed' | 'autofocus_cancelled' | 'flip' | 'flip_failed'
  | 'rotate' | 'rotate_failed' | 'guide_start' | 'guide_stop' | 'guide_lost' | 'guide_no_star'
  | 'guide_settle_failed' | 'guide_calibrated' | 'filter' | 'slew' | 'solve' | 'tracking' | 'home' | 'run_end' | 'shutdown';

export interface CaptureEvent {
  at: string;
  type: CaptureEventType;
  target: string | null;
  objectId: string | null;
  /** The line as the ASIAIR wrote it, in English. */
  message: string;
  data: Record<string, unknown>;
}

export interface CaptureTarget {
  target: string;
  objectId: string | null;
  firstAt: string;
  lastAt: string;
  lights: number;
  exposureSec: number;
}

export interface CaptureGuideRun {
  startAt: string;
  endAt: string | null;
  pierSide: string | null;
  frames: number;
  dropped: number;
  rmsRa: number | null;
  rmsDec: number | null;
  rmsTotal: number | null;
  peakRa: number | null;
  peakDec: number | null;
  /** [seconds since start, RA″, Dec″, dropped 0/1, settling 0/1]. */
  samples: [number, number | null, number | null, number, number][];
}

/** Mirrors CaptureNight in server/lib/asiair/captureLog.ts: one ASIAIR's record of one night. */
export interface CaptureNight {
  telescopeId: string;
  telescopeName: string | null;
  night: string;
  targets: CaptureTarget[];
  events: CaptureEvent[];
  guideRuns: CaptureGuideRun[];
  summary: {
    lights: number;
    flats: number;
    autofocus: number;
    autofocusFailed: number;
    flips: number;
    problems: number;
    rmsRa: number | null;
    rmsDec: number | null;
    rmsTotal: number | null;
    guideFrames: number;
    guideDropped: number;
  };
}

/** What the ASIAIR's own logs say about this night; empty when no ASIAIR logged it (or on an older server). */
export const getNightCaptureLog = (objectId: string, date: string) =>
  fetchJSON<{ nights: CaptureNight[] }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/capture-log`,
  );

/** The problems a night's record holds, as the server counts them for the logbook. */
export const CAPTURE_PROBLEMS: ReadonlySet<CaptureEventType> = new Set<CaptureEventType>([
  'center_failed', 'autofocus_failed', 'flip_failed', 'rotate_failed', 'guide_lost', 'guide_no_star',
]);
