/**
 * How the night's frames are holding up, for the control page: a point per measured frame (star count, star size, roundness, the
 * frame's grade against the rest of the night) and a verdict on the trend. A drift in focus shows as stars getting larger while their number
 * holds; clouds show as the number of stars falling; wind or a tracking fault as stars stretching.
 *
 * The measuring is the library's own (`frameAnalysis`): the same numbers and the same grading the Sub-frames list uses. Frames are read from the
 * telescope's share one at a time and only while a page is looking, a few per pass, newest first, so a long night builds up its history in
 * a few minutes instead of reading every frame at once. Results are kept in memory for the night; nothing is written anywhere.
 */
import { getActiveSite } from '../observingSites.js';
import { dawnOf } from './skyConditions.js';
import { smbGetFile } from '../smb.js';
import type { TelescopeProfile } from '../telescopes.js';
import { measureFrame, median, type FrameMetrics } from '../frameAnalysis/measure.js';
import { rankFrames, type FrameFlag, type FrameGrade } from '../frameAnalysis/ranking.js';
import { getShareReading, type ShareFrame } from './nowImaging.js';
import { log } from '../logger.js';

/** A page that has not asked in this long has gone, and the measuring stops. */
const WATCH_TTL_MS = 90_000;
const PASS_MS = 20_000;
/** Frames measured per pass: each is a read of about 16 MB over Wi-Fi plus a measurement. */
const MAX_PER_PASS = 4;
/** Points drawn across the night. */
const MAX_POINTS = 48;
const MAX_KEPT = 120;
/** Frames needed before a trend means anything, and how many of the first and last make the two ends being compared. */
const MIN_FRAMES = 6;
const BASELINE_FRAMES = 5;
const RECENT_FRAMES = 3;
const FOCUS_SOFTER = 1.2;
const FEWER_STARS = 0.6;
const POOR_FEWER_STARS = 0.4;
const STRETCHED = 1.4;
const NO_STARS = 5;
/** A finished run: the share of it with a problem that is worth a word, and the share that makes it a poor one. */
const RUN_WATCH_SHARE = 0.15;
const RUN_POOR_SHARE = 0.5;
/** One or two bad frames are chance, however short the run. */
const RUN_MIN_BAD_FRAMES = 3;
/** The longest time one measured frame stands for, so a pause in the run does not count as the frame beside it. */
const MAX_FRAME_SPAN_MS = 5 * 60_000;

export interface HealthFrame {
  name: string;
  /** When the frame landed, ISO. */
  at: string;
  starCount: number;
  /** Star size in pixels of the analyzed grid, null when no stars. */
  fwhm: number | null;
  elongation: number | null;
  grade: FrameGrade;
  flags: FrameFlag[];
}

/** A trend finding, as a code and the numbers behind it. The page words it in the viewer's language. */
export type HealthReason =
  | { code: 'focus'; percentSofter: number }
  | { code: 'clouds'; percentFewer: number }
  | { code: 'trails'; elongation: number }
  | { code: 'noStars' };

export interface HealthAssessment {
  /** `unknown` until there are enough frames to compare. */
  status: 'unknown' | 'good' | 'watch' | 'poor';
  reasons: HealthReason[];
  baseline: { fwhm: number | null; stars: number } | null;
  recent: { fwhm: number | null; stars: number } | null;
}

/** What went wrong in part of a run, and how much of the run it was. */
export interface RunReason {
  code: 'focus' | 'clouds' | 'trails';
  percentOfRun: number;
}

/** How a whole run went, for once it is over. `HealthAssessment` is about how it is going now. */
export interface RunAssessment {
  /** `unknown` when too few frames were taken in the dark. */
  status: HealthAssessment['status'];
  reasons: RunReason[];
  baseline: HealthAssessment['baseline'];
  /** When dawn came (ISO), if the run went on into it and the stars faded. Frames after it are not part of the grade. */
  dawnAt: string | null;
}

export interface SessionHealth {
  target: string | null;
  frames: HealthFrame[];
  /** Frames chosen for the chart that have not been measured yet. */
  pending: number;
  assessment: HealthAssessment;
  run: RunAssessment;
  error: string | null;
}

const numbers = (values: Array<number | null>): number[] => values.filter((v): v is number => v !== null && Number.isFinite(v));

const summarizeFrames = (set: Array<Pick<HealthFrame, 'starCount' | 'fwhm'>>) => ({
  fwhm: median(numbers(set.map(f => f.fwhm))),
  stars: median(set.map(f => f.starCount)) ?? 0,
});

/**
 * Grades a whole run, oldest frame first, by how much of it had a problem. Frames after `dawnMs` are left out: the sky brightening is
 * neither cloud nor a fault, and a night shot until the last star is not a poor one. Pure.
 */
export function assessRun(frames: Array<Pick<HealthFrame, 'at' | 'starCount' | 'fwhm' | 'elongation'>>, dawnMs: number | null): RunAssessment {
  const times = frames.map(f => Date.parse(f.at));
  const dark = dawnMs === null ? frames : frames.filter((_, i) => times[i] <= dawnMs);
  const late = frames.slice(dark.length);
  const first = summarizeFrames(frames.slice(0, BASELINE_FRAMES));
  const faded = late.length > 0 && summarizeFrames(late.slice(-RECENT_FRAMES)).stars <= first.stars * FEWER_STARS;
  const dawnAt = faded && dawnMs !== null ? new Date(dawnMs).toISOString() : null;
  if (dark.length < MIN_FRAMES) return { status: 'unknown', reasons: [], baseline: null, dawnAt };

  const baseline = summarizeFrames(dark.slice(0, BASELINE_FRAMES));
  // The latest frames are measured closer together than the rest, so each counts for the time around it, not as one of so many.
  const span = (i: number): number => {
    const around = (times[Math.min(i + 1, dark.length - 1)] - times[Math.max(i - 1, 0)]) / 2;
    return Math.min(Math.max(around, 1), MAX_FRAME_SPAN_MS);
  };
  const share: Record<RunReason['code'], number> = { clouds: 0, focus: 0, trails: 0 };
  const count: Record<RunReason['code'], number> = { clouds: 0, focus: 0, trails: 0 };
  let total = 0;
  let bad = 0;
  dark.forEach((f, i) => {
    const weight = span(i);
    // As in the trend: stars that are missing are cloud, and only stars that are there can be soft or stretched.
    const problem: RunReason['code'] | null = f.starCount < NO_STARS || f.starCount <= baseline.stars * FEWER_STARS ? 'clouds'
      : baseline.fwhm !== null && f.fwhm !== null && f.fwhm >= baseline.fwhm * FOCUS_SOFTER ? 'focus'
        : f.elongation !== null && f.elongation >= STRETCHED ? 'trails' : null;
    total += weight;
    if (problem !== null) { share[problem] += weight; count[problem]++; bad += weight; }
  });
  const reasons = (Object.keys(share) as Array<RunReason['code']>)
    .filter(code => count[code] >= RUN_MIN_BAD_FRAMES && share[code] / total >= RUN_WATCH_SHARE)
    .sort((a, b) => share[b] - share[a])
    .map(code => ({ code, percentOfRun: Math.round((share[code] / total) * 100) }));
  const status = reasons.length === 0 ? 'good' : bad / total >= RUN_POOR_SHARE ? 'poor' : 'watch';
  return { status, reasons, baseline, dawnAt };
}

/** Reads the trend of a night's measured frames, oldest first. Pure. */
export function assessHealth(frames: Array<Pick<HealthFrame, 'starCount' | 'fwhm' | 'elongation'>>): HealthAssessment {
  if (frames.length < MIN_FRAMES) return { status: 'unknown', reasons: [], baseline: null, recent: null };
  const start = frames.slice(0, BASELINE_FRAMES);
  const end = frames.slice(-RECENT_FRAMES);
  const baseline = summarizeFrames(start);
  const recent = summarizeFrames(end);
  const reasons: HealthReason[] = [];

  const fewer = baseline.stars > 0 ? 1 - recent.stars / baseline.stars : 0;
  const cloudy = baseline.stars > 0 && recent.stars <= baseline.stars * FEWER_STARS;
  if (recent.stars < NO_STARS) reasons.push({ code: 'noStars' });
  else if (cloudy) reasons.push({ code: 'clouds', percentFewer: Math.round(fewer * 100) });
  // Stars grow when the focus drifts, but they also grow in cloud, so a drop in their number is read as cloud and focus is only suspected
  // while the stars are still there.
  if (!cloudy && recent.stars >= NO_STARS && baseline.fwhm !== null && recent.fwhm !== null && recent.fwhm >= baseline.fwhm * FOCUS_SOFTER) {
    reasons.push({ code: 'focus', percentSofter: Math.round((recent.fwhm / baseline.fwhm - 1) * 100) });
  }
  const stretch = median(numbers(end.map(f => f.elongation)));
  if (stretch !== null && stretch >= STRETCHED) reasons.push({ code: 'trails', elongation: Math.round(stretch * 100) / 100 });

  const poor = reasons.some(r => r.code === 'noStars') || (cloudy && recent.stars <= baseline.stars * POOR_FEWER_STARS);
  return { status: poor ? 'poor' : reasons.length > 0 ? 'watch' : 'good', reasons, baseline, recent };
}

/**
 * Which of the night's frames to measure next, newest first: about [maxPoints] spread across the night, plus the latest few so a new frame is
 * picked up at once. The spread is every frame, every second, every fourth and so on (powers of two, counted from the first frame), so a frame
 * measured early stays one of the chosen when the night grows and the spacing widens, and the chart is not redrawn from scratch. Only
 * frames not measured yet are returned.
 */
export function selectFrames(frames: ShareFrame[], measured: ReadonlySet<string>, maxPoints = MAX_POINTS): string[] {
  const n = frames.length;
  if (n === 0) return [];
  let stride = 1;
  while (Math.ceil(n / stride) > maxPoints) stride *= 2;
  const picked = new Set<string>();
  for (let i = 0; i < n; i += stride) picked.add(frames[i].name);
  for (let i = Math.max(0, n - RECENT_FRAMES); i < n; i++) picked.add(frames[i].name);
  // Newest first, so what is happening now is on the chart before what happened at dusk.
  return frames.map(f => f.name).filter(name => picked.has(name) && !measured.has(name)).reverse();
}

interface Sample { name: string; mtimeMs: number; metrics: FrameMetrics }

/** One per telescope: measures the night's frames while a page is looking, and answers with what it has so far. */
export class HealthTracker {
  private samples = new Map<string, Sample>();
  private failed = new Set<string>();
  private folder: string | null = null;
  private target: string | null = null;
  private lastWatchedMs = 0;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private pending = 0;
  private error: string | null = null;

  constructor(private readonly profile: TelescopeProfile) {}

  /** A page asked: keep measuring for a while, and start now if it was idle. */
  watch(): void {
    this.lastWatchedMs = Date.now();
    if (!this.timer) this.timer = setInterval(() => void this.pass(), PASS_MS);
    void this.pass();
  }

  /** Stop now, whatever the watchdog would have done: used when Nebulis disconnects from the telescope. */
  stopWatching(): void {
    this.lastWatchedMs = 0;
    this.stop();
  }

  snapshot(): SessionHealth {
    const kept = [...this.samples.values()].sort((a, b) => a.mtimeMs - b.mtimeMs);
    // Each frame is graded against the rest of tonight's, the way the Sub-frames list does it.
    const ranked = kept.length > 0 ? rankFrames(kept.map(s => s.metrics)) : { verdicts: [] };
    const frames: HealthFrame[] = kept.map((s, i) => ({
      name: s.name,
      at: new Date(s.mtimeMs).toISOString(),
      starCount: s.metrics.starCount,
      fwhm: s.metrics.fwhm,
      elongation: s.metrics.elongation,
      grade: ranked.verdicts[i]?.grade ?? 'good',
      flags: ranked.verdicts[i]?.flags ?? [],
    }));
    const dawn = kept.length > 0 ? dawnOf(getActiveSite(), new Date(kept[0].mtimeMs)) : null;
    return { target: this.target, frames, pending: this.pending, assessment: assessHealth(frames), run: assessRun(frames, dawn?.getTime() ?? null), error: this.error };
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async pass(): Promise<void> {
    if (this.busy) return;
    if (Date.now() - this.lastWatchedMs > WATCH_TTL_MS) { this.stop(); return; }
    this.busy = true;
    try {
      const reading = await getShareReading(this.profile, Date.now());
      this.error = null;
      if (!reading) { this.pending = 0; return; }
      // Another target, or another night, is another set of frames.
      const key = `${reading.folder}|${reading.frames[0]?.name ?? ''}`;
      if (this.folder !== null && key !== this.folder) { this.samples.clear(); this.failed.clear(); }
      this.folder = key;
      this.target = reading.target;

      const done = new Set([...this.samples.keys(), ...this.failed]);
      const wanted = selectFrames(reading.frames, done);
      const byName = new Map(reading.frames.map(f => [f.name, f]));
      let measured = 0;
      for (const name of wanted) {
        if (measured >= MAX_PER_PASS) break;
        const frame = byName.get(name);
        if (!frame) continue;
        try {
          const buf = await smbGetFile(`MyWorks/${reading.folder}/${name}`, undefined, this.profile);
          this.samples.set(name, { name, mtimeMs: frame.mtimeMs, metrics: measureFrame(buf) });
        } catch (err) {
          // A frame that cannot be read or measured (still being written, too small) is skipped, not retried every pass.
          this.failed.add(name);
          log.debug({ err: err instanceof Error ? err.message : String(err), file: name }, '[session-health] frame skipped');
        }
        measured++;
      }
      this.pending = Math.max(0, wanted.length - measured);
      this.trim();
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
    } finally {
      this.busy = false;
    }
  }

  private trim(): void {
    if (this.samples.size <= MAX_KEPT) return;
    const oldest = [...this.samples.values()].sort((a, b) => a.mtimeMs - b.mtimeMs).slice(0, this.samples.size - MAX_KEPT);
    for (const s of oldest) this.samples.delete(s.name);
  }
}

const trackers = new Map<string, HealthTracker>();

/** Forget a telescope's frame-measuring tracker, for a profile that was edited or removed. */
export function dropHealthTracker(profileId: string): void {
  trackers.get(profileId)?.stopWatching();
  trackers.delete(profileId);
}

/** The telescope's tracker if a page has made one, without making one. For readers that must never start a measurement. */
export function peekHealthTracker(profileId: string): HealthTracker | null {
  return trackers.get(profileId) ?? null;
}

export function getHealthTracker(profile: TelescopeProfile): HealthTracker {
  let tracker = trackers.get(profile.id);
  if (!tracker) { tracker = new HealthTracker(profile); trackers.set(profile.id, tracker); }
  return tracker;
}
