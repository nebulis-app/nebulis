import { fetchJSON, authHeaders, BASE } from './client';
import type { SessionFile } from '../../types';

export type FrameFlag = 'clouds' | 'faint' | 'trails' | 'soft' | 'streak' | 'spots' | 'noStars' | 'noisy';
export type FrameGrade = 'good' | 'fair' | 'bad';

export interface FrameMetrics {
  width: number;
  height: number;
  starCount: number;
  fwhm: number | null;
  elongation: number | null;
  orientation: number | null;
  background: number;
  noise: number;
  gradient: number;
  peakSNR: number | null;
  /** Star flux (median of the stars ranked 20th–120th by flux): follows transparency. Absent on old results. */
  signal?: number | null;
  streak: { angle: number; strength: number } | null;
  saturatedFraction: number;
  /** How plainly the photographed object shows: its brighter part over the sky around it, in units of the sky's spread. Absent on old results. */
  target?: { x: number; y: number; radius: number; signal: number; snr: number } | null;
  /** Round shadows on the picture, in grid pixels. Absent on old results. */
  spots?: { x: number; y: number; diameter: number; depth: number }[];
  ra: number | null;
  dec: number | null;
  /** The sky's own brightness, when a matching dark was found (server/lib/frameAnalysis/skyBackground.ts). Absent on old results. */
  sky?: { aduPerSecond: number; electronsPerSecond: number | null; electronsPerSecondPerArcsec2: number | null; darkLevel: number; darkBundle: string } | null;
}

/** The night's sky against the darkest other night of the same filter, exposure and rig. */
export interface NightSky {
  aduPerSecond: number;
  /** Null when the camera's converter depth is not known: only ADU rates then. */
  electronsPerSecond: number | null;
  electronsPerSecondPerArcsec2: number | null;
  frames: number;
  darkest: { night: string; aduPerSecond: number } | null;
  magnitudesBrighter: number | null;
}

/** One finding with the numbers behind it. The sentence is built in the UI so it follows the display language. */
export type FrameReason =
  | { flag: 'noStars'; stars: number; typical: number }
  | { flag: 'clouds'; stars: number; typical: number; percentFewer: number; percentDimmer?: number | null; brighterSky: boolean }
  | { flag: 'trails'; ratio: number; angle: number | null; plain: boolean }
  | { flag: 'soft'; fwhm: number; typical: number }
  | { flag: 'streak'; angle: number }
  | { flag: 'noisy'; percentAbove: number }
  | { flag: 'faint'; percent: number; targetPercent: number | null; brighterSky: boolean }
  | { flag: 'spots'; count: number; otherNights: boolean };

export interface FrameVerdict {
  score: number;
  grade: FrameGrade;
  flags: FrameFlag[];
  reasons: FrameReason[];
}

export interface FrameReference {
  stars: number;
  fwhm: number;
  elongation: number;
  noise: number;
  background: number;
  signal?: number | null;
  snr?: number | null;
  bestSnr?: number | null;
  bestTarget?: number | null;
  otherFrames?: number;
  otherNoise?: number | null;
  weak: boolean;
}

export interface FrameAnalysisRow {
  /** The set the frame was judged in. Absent on older servers, null until measured. */
  comparisonSet?: string | null;
  /** The mosaic panel the frame was shot for (`1-2`); absent on older servers, null outside a mosaic. */
  panel?: string | null;
  path: string;
  name: string;
  timestamp: string | null;
  thumbUrl: string | null;
  downloadUrl: string;
  /** The library's record of the file, so a viewer opens it without a second lookup. */
  file: SessionFile;
  /** Null until the frame has been measured. */
  metrics: FrameMetrics | null;
  verdict: FrameVerdict | null;
  /** The user's own keep / reject call, or null to follow the grade. */
  review: 'keep' | 'reject' | null;
  /** Whether the frame belongs in a stack: the review if there is one, else not graded bad. */
  kept: boolean;
  /** Camera angle on a rotator, when the frame says. Absent on older servers. */
  cameraAngleDeg?: number | null;
}

export interface FrameAnalysisReport {
  objectId: string;
  /** The objects holding frames this night (the base and any variant asked for). Absent on older servers. */
  objectIds?: string[];
  date: string;
  frames: FrameAnalysisRow[];
  reference: FrameReference | null;
  /** Absent on older servers, null without a matching dark. */
  sky?: NightSky | null;
  measured: number;
  total: number;
  /** False for the Sun, Moon and planets: no measurements, no verdicts. Absent on older servers, which grade them. */
  graded?: boolean;
  /** Frames of this night waiting for, or being measured by, the server's background worker. */
  pending: number;
  /** Frames that could not be read, with the reason, until they are asked for again. */
  failures: Record<string, string>;
}

export const getFrameAnalysis = (
  objectId: string,
  date: string,
  opts: { includeVariants?: boolean; signal?: AbortSignal } = {},
) =>
  fetchJSON<FrameAnalysisReport>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/frame-analysis`
      + (opts.includeVariants ? '?includeVariants=1' : ''),
    { signal: opts.signal },
  );

/** One frame as the night list needs it: its path, the person's decision and the grade. */
export interface NightQueueFrame {
  path: string;
  review: 'keep' | 'reject' | null;
  verdict: Pick<FrameVerdict, 'grade' | 'flags'> | null;
}

/** A night's counts and slim frames, from the object page's one call for all its nights. */
export interface NightQueueReport {
  date: string;
  total: number;
  measured: number;
  pending: number;
  failures: Record<string, string>;
  frames: NightQueueFrame[];
  graded?: boolean;
}

/** The review queue of several nights of an object in one request (no metrics, no file records). Never measures. */
export const getFrameNights = (
  objectId: string,
  dates: readonly string[],
  opts: { includeVariants?: boolean; signal?: AbortSignal } = {},
) =>
  fetchJSON<{ objectId: string; nights: Array<NightQueueReport | { date: string; error: string }> }>(
    `/library/objects/${encodeURIComponent(objectId)}/frame-analysis/nights?dates=${encodeURIComponent(dates.join(','))}`
      + (opts.includeVariants ? '&includeVariants=1' : ''),
    { signal: opts.signal },
  );

/** Ask the server to measure whatever of a night is not measured yet, in the background. Safe to repeat. */
export const queueFrameMeasuring = (
  objectId: string,
  date: string,
  opts: { includeVariants?: boolean; force?: boolean } = {},
) =>
  fetchJSON<{ queued: number; pending: number; total: number }>(
    `/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/frame-analysis/measure`,
    { method: 'POST', body: JSON.stringify({ includeVariants: opts.includeVariants === true, force: opts.force === true }) },
  );

/** Mark a frame keep (true), reject (false), or back to following its grade (null). */
export const setFrameReview = (path: string, keep: boolean | null) =>
  fetchJSON<{ path: string; keep: boolean | null }>('/library/frame-analysis/review', {
    method: 'PUT',
    body: JSON.stringify({ path, keep }),
  });

/** One batch's worth of decisions: the whole selection in a single request. */
export interface FrameReviewDecision {
  path: string;
  keep: boolean | null;
}

export interface FrameReviewBatchResult {
  /** Paths the server saved. */
  updated: string[];
  /** Paths it refused, with the reason, so the list can name them instead of losing the batch. */
  failures: Array<{ path: string; message: string }>;
  count: number;
}

/**
 * Save a selection's decisions at once. The server checks every path and writes the rest in one
 * transaction, so one stale row does not throw away the other thirty-nine.
 */
export const setFrameReviews = (decisions: FrameReviewDecision[]) =>
  fetchJSON<FrameReviewBatchResult>('/library/frame-analysis/review', {
    method: 'POST',
    body: JSON.stringify({ decisions }),
  });

/**
 * Try a frame again after it could not be read. Clears the stored attempt count, which is what makes
 * the next attempt real: without this the background worker would keep skipping it.
 */
export const retryFrame = (path: string) =>
  fetchJSON<{ path: string; queued: boolean }>('/library/frame-analysis/retry', {
    method: 'POST',
    body: JSON.stringify({ path }),
  });

/** Queue every frame in the library that still has no measurement. Admin only. */
export const measureAllFrames = () =>
  fetchJSON<{ queued: number; pending: number; remaining: number }>('/library/frame-analysis/measure-all', {
    method: 'POST',
    body: JSON.stringify({}),
  });

/** The night's analysis as a CSV file (with an `accepted` column), saved through the browser. */
export async function downloadFrameAnalysisCsv(objectId: string, date: string, includeVariants = false): Promise<void> {
  const url = `${BASE}/library/objects/${encodeURIComponent(objectId)}/sessions/${encodeURIComponent(date)}/frame-analysis.csv`
    + (includeVariants ? '?includeVariants=1' : '');
  const res = await fetch(url, { headers: authHeaders() });
  if (!res.ok) throw new Error(res.statusText);
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${objectId}_${date}_frames.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** A stacked preview's picture, once made (jjmartres/nebulis#105). */
export interface StackPreviewMeta {
  key: string;
  frames: number;
  used: number;
  skipped: number;
  reference: string;
  width: number;
  height: number;
  channels: number;
  createdAt: string;
}

export type FilterBand = 'L' | 'R' | 'G' | 'B' | 'Ha' | 'OIII' | 'SII';
export type CompositePreset = 'rgb' | 'lrgb' | 'sho' | 'hoo';

/** One group of frames stacked together: one filter, camera and size, one mosaic panel, over the nights asked for. */
export interface StackGroupState {
  group: string;
  filter: string | null;
  band: FilterBand | null;
  camera: string | null;
  panel: string | null;
  color: boolean | null;
  exposures: string[];
  nights: string[];
  frames: number;
  capped: number;
  rejected: number;
  state: 'none' | 'queued' | 'running' | 'ready' | 'failed';
  progress: { phase: 'align' | 'stack'; done: number; total: number } | null;
  preview: StackPreviewMeta | null;
  error: string | null;
}

export interface CompositeOption {
  family: string;
  camera: string | null;
  panel: string | null;
  preset: CompositePreset;
  groups: Partial<Record<FilterBand, string>>;
  ready: boolean;
}

export interface StackPreviewReport {
  available: string[];
  nights: string[];
  groups: StackGroupState[];
  composites: CompositeOption[];
}

const stackBase = (objectId: string) => `/library/objects/${encodeURIComponent(objectId)}/stack-preview`;
const variants = (includeVariants: boolean, sep: '?' | '&') => (includeVariants ? `${sep}includeVariants=1` : '');

/** The object's groups over `nights` (all its nights when null) and where each stands; starts nothing. */
export const getStackPreviews = (objectId: string, nights: string[] | null, includeVariants = false) =>
  fetchJSON<StackPreviewReport>(
    `${stackBase(objectId)}${nights && nights.length ? `?nights=${encodeURIComponent(nights.join(','))}` : ''}`
      + variants(includeVariants, nights && nights.length ? '&' : '?'),
  );

/** Start the previews of `groups` in the background (admin). Safe to repeat. */
export const startStackPreviews = (objectId: string, nights: string[] | null, groups: string[], includeVariants = false) =>
  fetchJSON<StackPreviewReport>(`${stackBase(objectId)}${variants(includeVariants, '?')}`, {
    method: 'POST',
    body: JSON.stringify({ nights, groups }),
  });

/** A color picture from ready mono stacks. */
export const composeStackPreviews = (objectId: string, nights: string[] | null, family: string, preset: CompositePreset, includeVariants = false) =>
  fetchJSON<{ key: string; width: number; height: number }>(`${stackBase(objectId)}/composite${variants(includeVariants, '?')}`, {
    method: 'POST',
    body: JSON.stringify({ nights, family, preset }),
  });

/** A stacked picture by its key; the key changes with the frames, so it is cached for good. */
export const stackPreviewImageUrl = (key: string) => `${BASE}/library/stack-preview/${encodeURIComponent(key)}.jpg`;
