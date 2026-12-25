/**
 * Turns each frame's measurements into a verdict by comparing it with the rest of its night: what counts as few
 * stars, soft stars or a bright sky is whatever this night's typical frame shows, so a hazy night is not all marked
 * bad. A port of the macOS app's `FrameRanking`; the thresholds are meant to agree.
 *
 * Reasons are returned as a code plus the numbers behind it, never as a sentence. The server has no notion of the
 * client's language, and the web UI turns each one into text through its own translations.
 */
import { median, type FrameMetrics, type FrameSpot } from './measure.js';

export const FRAME_FLAGS = ['clouds', 'faint', 'trails', 'soft', 'streak', 'spots', 'noStars', 'noisy', 'blocked'] as const;
export type FrameFlag = typeof FRAME_FLAGS[number];
export type FrameGrade = 'good' | 'fair' | 'bad';

export type FrameReason =
  | { flag: 'noStars'; stars: number; typical: number }
  /** `percentDimmer`: how much less light the stars bring than in the night's best frames, when measured. */
  | { flag: 'clouds'; stars: number; typical: number; percentFewer: number; percentDimmer: number | null; brighterSky: boolean }
  /** `plain` is a stretch of 2:1 or more, which makes a frame bad. Less is a slight smear. */
  | { flag: 'trails'; ratio: number; angle: number | null; plain: boolean }
  | { flag: 'soft'; fwhm: number; typical: number }
  | { flag: 'streak'; angle: number }
  | { flag: 'noisy'; percentAbove: number }
  /**
   * Well below what this object's other nights gave (same filter and exposure): `percent` of their signal over noise,
   * and of how plainly the object itself showed when that was measured. `brighterSky` when the sky was brighter than
   * on those nights (Moon, twilight, haze lit from below).
   */
  | { flag: 'faint'; percent: number; targetPercent: number | null; brighterSky: boolean }
  /** Round shadows that the other frames do not share: dew or frost near the sensor, which flats taken another time do not correct. */
  | { flag: 'spots'; count: number; otherNights: boolean }
  /**
   * The sky level jumps from place to place instead of changing smoothly: a roof, a tree or a wall in the view.
   * `percent` is the variation over the sky's level. `sure` when most comparable frames do not show it, which makes the
   * frame bad. Without such frames it can also be a bright nebula that fills the view, so it is only pointed out.
   */
  | { flag: 'blocked'; percent: number; sure: boolean };

export interface FrameVerdict {
  score: number;
  grade: FrameGrade;
  flags: FrameFlag[];
  reasons: FrameReason[];
}

/** What a typical frame of the set looks like. */
export interface FrameReference {
  stars: number;
  fwhm: number;
  elongation: number;
  noise: number;
  background: number;
  /** Star flux of the set's better frames (90th percentile): what a clear frame brings in. Null when not measured. */
  signal: number | null;
  /** Point-source signal over noise of the set's better frames (90th percentile), see `pointSNR`. */
  snr: number | null;
  /**
   * The same, over this night and the object's other nights with the same filter and exposure: what a good night
   * gives. Null without other nights.
   */
  bestSnr?: number | null;
  /** How plainly the object shows in the better frames over all those nights (90th percentile). */
  bestTarget?: number | null;
  /** Frames of other nights this was compared with. */
  otherFrames?: number;
  /** Median noise of those frames. */
  otherNoise?: number | null;
  /** Too few frames to trust a comparison with the set. */
  weak: boolean;
}

/**
 * How far apart two pointings may be and still count as the same part of the sky, and how many such frames a
 * comparison needs before it is better than the whole night's.
 */
const NEIGHBOR_RADIUS_DEG = 1.0;
const MIN_NEIGHBORS = 5;

export function referenceFor(all: FrameMetrics[]): FrameReference {
  // Frames that show nothing would drag the typical star count down and hide a cloudy night's decline.
  const seen = all.filter(m => m.starCount >= 5);
  const base = seen.length === 0 ? all : seen;
  const nums = (pick: (m: FrameMetrics) => number | null): number[] =>
    base.map(pick).filter((v): v is number => v !== null);
  return {
    stars: median(base.map(m => m.starCount)) ?? 0,
    fwhm: median(nums(m => m.fwhm)) ?? 3,
    elongation: median(nums(m => m.elongation)) ?? 1.1,
    noise: median(base.map(m => m.noise)) ?? 1,
    background: median(base.map(m => m.background)) ?? 0,
    signal: quantile(nums(m => m.signal), 0.9),
    snr: quantile(nums(pointSNR), 0.9),
    weak: all.length < 5,
  };
}

/**
 * How well a frame records faint point sources: the stars' flux over the noise of an aperture their size
 * (background-limited photometry: noise grows with the aperture's width). Transparency, sky brightness and seeing all
 * move it, in the proportion they cost the stack.
 */
export function pointSNR(m: FrameMetrics): number | null {
  return m.signal !== null && m.signal > 0 && m.fwhm !== null && m.fwhm > 0 && m.noise > 0 ? m.signal / (m.noise * m.fwhm) : null;
}

function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/** What other frames say about one frame's spots. */
export interface SpotContext {
  /**
   * Spots seen on enough of the comparison frames to be dust or a dark patch of the field itself: 30 % of other
   * nights' frames, or half of this night's own.
   */
  persistent: FrameSpot[];
  /** Whether the comparison is with other nights (true) or only with this night's other frames. */
  otherNights: boolean;
}

/**
 * The verdict on one frame against its set.
 *
 * The score is the frame's point-source signal over noise as a share of the set's better frames (90th percentile),
 * so 100 is as good as this night gets and 70 is a frame that brings 70 % of the signal to noise of those. It is
 * docked further for stretched stars, which the stack keeps (from an elongation of 1.2), by 10 % for a streak, which
 * rejection usually takes out, and by 15 % for sensor spots. Each finding is reported on its own, with the numbers
 * behind it.
 */
export function verdictFor(m: FrameMetrics, ref: FrameReference, spotContext: SpotContext | null = null, blocked: BlockedView = 'no'): FrameVerdict {
  const flags: FrameFlag[] = [];
  const reasons: FrameReason[] = [];
  let severe = false;

  const typicalStars = Math.round(ref.stars);
  const starRatio = ref.stars >= 8 ? m.starCount / ref.stars : 1;
  const signalRatio = m.signal !== null && ref.signal !== null && ref.signal > 0 ? m.signal / ref.signal : null;
  const brighterSky = ref.noise > 0 && (m.background - ref.background) / ref.noise > 6;
  if (m.starCount < 5 && ref.stars >= 8) {
    flags.push('noStars'); severe = true;
    reasons.push({ flag: 'noStars', stars: m.starCount, typical: typicalStars });
  } else if (!ref.weak && ((signalRatio !== null && signalRatio < 0.65) || starRatio < 0.55)) {
    // Thin cloud, haze or dew dims every star by the same share, which the stars' flux shows at once; the star
    // count only falls once the faint ones sink into the noise, far later.
    const dimmed = signalRatio !== null && signalRatio < 0.65;
    flags.push('clouds');
    if (starRatio < 0.55 || (signalRatio !== null && signalRatio < 0.4)) severe = true;
    reasons.push({
      flag: 'clouds', stars: m.starCount, typical: typicalStars,
      percentFewer: Math.max(0, Math.round((1 - starRatio) * 100)),
      percentDimmer: dimmed ? Math.round((1 - signalRatio) * 100) : null,
      // Cloud lit from below also brightens the sky.
      brighterSky,
    });
  }

  if (m.elongation !== null) {
    const e = m.elongation;
    if ((e >= 1.3 && e > ref.elongation + 0.12) || e >= 1.5) {
      flags.push('trails');
      // At 1.6 the stars are plainly oval in the stack; below that it is a slight smear.
      const plain = e >= 1.6;
      if (plain) severe = true;
      reasons.push({ flag: 'trails', ratio: e, angle: m.orientation, plain });
    }
  }

  if (m.fwhm !== null && ref.fwhm > 0 && m.fwhm > ref.fwhm * 1.25 && !flags.includes('clouds')) {
    flags.push('soft');
    reasons.push({ flag: 'soft', fwhm: m.fwhm, typical: ref.fwhm });
  }

  if (m.streak !== null) {
    flags.push('streak');
    reasons.push({ flag: 'streak', angle: m.streak.angle });
  }

  if (ref.noise > 0 && m.noise > ref.noise * 1.3 && !flags.includes('noStars')) {
    flags.push('noisy');
    reasons.push({ flag: 'noisy', percentAbove: Math.round((m.noise / ref.noise - 1) * 100) });
  }

  const snr = pointSNR(m);
  // Against the object's other nights: a night that is poor all through (a full Moon, dew from the start) looks
  // fine against itself.
  if (snr !== null && ref.bestSnr != null && ref.bestSnr > 0 && !flags.includes('clouds') && !flags.includes('noStars')) {
    const share = snr / ref.bestSnr;
    if (share < 0.6) {
      flags.push('faint');
      if (share < 0.35) severe = true;
      const targetShare = m.target && ref.bestTarget != null && ref.bestTarget > 0 ? m.target.snr / ref.bestTarget : null;
      reasons.push({
        flag: 'faint', percent: Math.round(share * 100),
        targetPercent: targetShare === null ? null : Math.max(0, Math.round(targetShare * 100)),
        brighterSky: ref.otherNoise != null && ref.otherNoise > 0 && m.noise > ref.otherNoise * 1.3,
      });
    }
  }

  const fresh = spotContext ? newSpots(m.spots, spotContext.persistent) : [];
  if (fresh.length > 0) {
    flags.push('spots');
    reasons.push({ flag: 'spots', count: fresh.length, otherNights: spotContext!.otherNights });
  }

  if (blocked !== 'no') {
    flags.push('blocked');
    if (blocked === 'yes') severe = true;
    reasons.push({ flag: 'blocked', percent: Math.round(m.gradient * 100), sure: blocked === 'yes' });
  }

  const unit = (x: number): number => Math.min(Math.max(x, 0), 1);
  let quality: number;
  const yardstick = Math.max(ref.snr ?? 0, ref.bestSnr ?? 0);
  if (snr !== null && yardstick > 0) {
    quality = unit(snr / yardstick);
  } else {
    // Not enough stars measured for a flux: fall back on what the set says about count, width and noise.
    const sharp = m.fwhm !== null && m.fwhm > 0 && ref.fwhm > 0 ? unit(ref.fwhm / m.fwhm) : 0.6;
    const quiet = m.noise > 0 && ref.noise > 0 ? unit(ref.noise / m.noise) : 0.6;
    quality = unit(starRatio) * sharp * quiet;
  }
  const e = m.elongation ?? 1;
  const round = e <= 1.2 ? 1 : Math.max(0.3, 1 - (e - 1.2) * 0.8);
  let score = 100 * quality * round;
  if (flags.includes('streak')) score *= 0.9;
  if (flags.includes('spots')) score *= 0.85;
  if (flags.includes('noStars')) score = 0;
  const rounded = Math.round(Math.min(Math.max(score, 0), 100));

  let grade: FrameGrade;
  if (severe || rounded < 50) grade = 'bad';
  else if (rounded < 75 || flags.length > 0) grade = 'fair';
  else grade = 'good';
  return { score: rounded, grade, flags, reasons };
}

/** Spots of `spots` with no spot of `known` near them (within half the larger of the two, plus two blocks). */
function newSpots(spots: FrameSpot[], known: FrameSpot[]): FrameSpot[] {
  return spots.filter(s => !known.some(k => Math.hypot(s.x - k.x, s.y - k.y) <= Math.max(s.diameter, k.diameter) / 2 + 16));
}

/**
 * Spots that most of `frames` share (at least `share` of them): dust that stays put, or a dark patch of the field.
 * Each frame's spots are matched against the others'; one representative is kept per place.
 */
export function persistentSpots(frames: FrameMetrics[], share: number): FrameSpot[] {
  if (frames.length === 0) return [];
  const out: FrameSpot[] = [];
  for (const f of frames) {
    for (const s of f.spots) {
      if (out.some(o => Math.hypot(o.x - s.x, o.y - s.y) <= Math.max(o.diameter, s.diameter) / 2 + 16)) continue;
      const seen = frames.filter(o => o.spots.some(t => Math.hypot(t.x - s.x, t.y - s.y) <= Math.max(t.diameter, s.diameter) / 2 + 16)).length;
      if (seen >= frames.length * share) out.push(s);
    }
  }
  return out;
}

const MIN_HISTORY = 10;

/** Sky that varies by a fifth of its level, with this much of it not smooth, is not open sky. */
const BLOCKED_GRADIENT = 0.2;
const BLOCKED_ROUGHNESS = 0.12;

/** `maybe`: it looks blocked, with too little to compare it with to be sure. */
type BlockedView = 'no' | 'maybe' | 'yes';

function looksBlocked(m: FrameMetrics): boolean {
  return m.gradient >= BLOCKED_GRADIENT && (m.roughness ?? 0) >= BLOCKED_ROUGHNESS;
}

/**
 * Whether something stands in the frame's view. This is the one finding that does not start from the rest of the night,
 * because a night shot into a roof looks fine against itself. A bright nebula that fills the view can look the same, but
 * it is there every night: other nights of the same field settle it, else the rest of this one can only confirm it.
 */
function blockedView(m: FrameMetrics, night: FrameMetrics[], history: FrameMetrics[]): BlockedView {
  if (!looksBlocked(m)) return 'no';
  const sameField = (o: FrameMetrics): boolean => o !== m && (m.ra === null || m.dec === null || near(m.ra, m.dec, o));
  const common = (frames: FrameMetrics[]): boolean => frames.filter(looksBlocked).length >= frames.length / 2;
  const others = history.filter(sameField);
  if (others.length >= MIN_HISTORY) return common(others) ? 'no' : 'yes';
  const tonight = night.filter(sameField);
  return tonight.length >= MIN_HISTORY && !common(tonight) ? 'yes' : 'maybe';
}

/** Whether `o` was pointed within about a degree of (ra, dec), in degrees. */
function near(ra: number, dec: number, o: FrameMetrics): boolean {
  if (o.ra === null || o.dec === null) return false;
  let dra = Math.abs(ra - o.ra);
  if (dra > 180) dra = 360 - dra;
  return Math.hypot(dra * Math.cos(dec * Math.PI / 180), dec - o.dec) <= NEIGHBOR_RADIUS_DEG;
}

/**
 * A mosaic points somewhere new every frame, and the stars differ field to field (a dusty field shows fewer), so a
 * frame is judged against the ones taken within about a degree of it. Without pointing, or with too few neighbors,
 * it is judged against the whole night, which is the right yardstick for one target.
 *
 * `history` is the object's frames from other nights with the same filter and exposure, when there are any. With
 * enough of them the score is against the better of this night and those, so a night that was poor all through
 * (a full Moon, dew from the start) no longer scores as if it were a good one; and a spot is only reported when
 * those nights did not have it, so dust that stays put and dark patches of the field are left alone.
 *
 * `deleted` is the night's frames of the same set that the user deleted. They get no verdict, but they still count in
 * the night's yardsticks (the typical stars, sharpness and signal, the neighbors, the spots), so deleting the flagged
 * frames does not move the grades of the frames left (nebulis-app/nebulis#186).
 */
export function rankFrames(
  metrics: FrameMetrics[],
  history: FrameMetrics[] = [],
  deleted: FrameMetrics[] = [],
): { verdicts: FrameVerdict[]; reference: FrameReference | null } {
  if (metrics.length === 0) return { verdicts: [], reference: null };
  const night = deleted.length > 0 ? [...metrics, ...deleted] : metrics;
  const withHistory = history.length >= MIN_HISTORY;
  const all = withHistory ? [...night, ...history] : night;
  const bestSnr = withHistory ? quantile(all.map(pointSNR).filter((v): v is number => v !== null), 0.9) : null;
  const bestTarget = withHistory ? quantile(all.flatMap(m => (m.target ? [m.target.snr] : [])), 0.9) : null;
  const otherNoise = withHistory ? median(history.map(m => m.noise)) : null;
  const extend = (r: FrameReference): FrameReference => ({ ...r, bestSnr, bestTarget, otherNoise, otherFrames: withHistory ? history.length : 0 });

  // Dust stays where it is from night to night; dew and frost near the sensor come and go. With other nights, a spot
  // is new when fewer than 30 % of those frames have it. Without, a spot is new when fewer than half of this night's
  // frames have it.
  const spotContext: SpotContext | null = withHistory
    ? { persistent: persistentSpots(history, 0.3), otherNights: true }
    : night.length >= MIN_HISTORY ? { persistent: persistentSpots(night, 0.5), otherNights: false } : null;

  const global = extend(referenceFor(night));
  const located = night.filter(m => m.ra !== null && m.dec !== null);
  const verdicts = metrics.map(m => {
    const blocked = blockedView(m, night, history);
    const { ra, dec } = m;
    if (ra === null || dec === null || located.length < MIN_NEIGHBORS) return verdictFor(m, global, spotContext, blocked);
    const neighbors = located.filter(o => near(ra, dec, o));
    return verdictFor(m, neighbors.length >= MIN_NEIGHBORS ? extend(referenceFor(neighbors)) : global, spotContext, blocked);
  });
  return { verdicts, reference: global };
}

/**
 * Whether a frame belongs in a stack. The user's call (`'keep'` / `'reject'`) wins; otherwise a frame is kept unless
 * the telescope refused to stack it (`isTelescopeRejectedFrame`) or the analyzer graded it bad. The telescope's
 * refusal comes before the grade: a grade compares a frame with the rest of its night, so a night shot into a roof
 * grades well. A frame that has not been measured has no grade against it, so it is kept.
 */
export function isFrameKept(review: 'keep' | 'reject' | null, verdict: FrameVerdict | null, telescopeRejected = false): boolean {
  if (review) return review === 'keep';
  if (telescopeRejected) return false;
  return verdict?.grade !== 'bad';
}

/**
 * Maps each focal length to the shortest one of its group, where a group holds every length within 5 % of its
 * shortest. Built from the lengths actually present, so two close values are never split by a fixed boundary.
 */
export function focalGroups(focals: number[]): (focal: number) => number {
  const sorted = [...new Set(focals)].sort((a, b) => a - b);
  const groupOf = new Map<number, number>();
  let start = NaN;
  for (const f of sorted) {
    if (!(f <= start * 1.05)) start = f;
    groupOf.set(f, start);
  }
  return f => groupOf.get(f) ?? f;
}

/** One measured frame with what the file name says about how it was taken. */
export interface NightFrame {
  filter: string | null;
  exposure: string | null;
  metrics: FrameMetrics;
  /** The optical train recorded for the frame's night (see `sessionTrainKey` in sessionOptics.ts), or null/absent
   *  when none is, and the train is then read from the headers. */
  train?: string | null;
  /** The mosaic panel the frame was shot for (`1-2`), or null/absent outside a mosaic. */
  panel?: string | null;
}

/**
 * Frames are compared only with frames taken the same way: the same filter and exposure, through the same optical
 * train (a library can hold one object shot with several telescopes, or one OTA with and without a reducer), at the
 * same frame size (binning, crop).
 *
 * The train is the one recorded for the session (Settings → Telescopes → optical configurations, chosen per night or
 * matched by focal length; see sessionOptics.ts) when there is one: two nights with and without the reducer then
 * never mix, even when their headers look alike. Two cameras never mix. Without a train it is read from the headers, as before: the same camera
 * at the same focal length, where FOCALLEN, often rounded or entered by hand, counts as the same within 5 % of the
 * shortest one in its group (see `focalGroups`).
 */
export function comparisonKey(
  filter: string | null,
  exposure: string | null,
  m: Pick<FrameMetrics, 'rig' | 'width' | 'height'>,
  focalOf: (focal: number) => number,
  train: string | null = null,
  panel: string | null = null,
): string {
  // The camera stays in the key either way: a file with no telescope recorded takes the night's train, and another
  // camera's frames must not come along with it.
  const camera = (m.rig.camera ?? '').toLowerCase();
  const how = train !== null
    ? [`train:${train}`, camera]
    : [camera, m.rig.focal !== null ? focalOf(m.rig.focal) : ''];
  const key = [(filter ?? '').trim().toLowerCase(), (exposure ?? '').trim(), ...how, `${m.width}x${m.height}`];
  // Each panel of a mosaic is its own star field, with its own star count and background: a panel on the galaxy's
  // core would make the one on its outskirts read as clouded. Outside a mosaic the key is unchanged.
  if (panel) key.push(`panel:${panel}`);
  return key.join('|');
}

function setKey(f: NightFrame, focalOf: (focal: number) => number): string {
  return comparisonKey(f.filter, f.exposure, f.metrics, focalOf, f.train ?? null, f.panel ?? null);
}

/**
 * The verdicts for a night's measured frames, one per frame in the order given. Frames are only comparable through the
 * same filter for the same time: a D2 frame brings far less light than a D1 one, a 60 s frame less than a 180 s one,
 * and judged together the weaker set would read as clouded. `other` is the object's measured frames from other nights.
 * The reference is that of the night's largest set. `deleted` is the night's frames the user deleted: they get no
 * verdict and are in no set's count, but each still counts in its set's yardsticks (see `rankFrames`).
 */
export function rankNight(frames: NightFrame[], other: NightFrame[], deleted: NightFrame[] = []): {
  verdicts: FrameVerdict[];
  reference: FrameReference | null;
  /** The night's largest set: its frames and the other nights' frames it was compared with, as indices into the
   *  arrays given. Null when no frame was given. */
  mainSet: { frames: number[]; other: number[] } | null;
  /** The set each frame was judged in, in the order given: the comparison key (see `comparisonKey`). */
  keys: string[];
} {
  const focalOf = focalGroups([...frames, ...other, ...deleted].map(f => f.metrics.rig.focal).filter((f): f is number => f !== null));
  const history = new Map<string, FrameMetrics[]>();
  const historyIndices = new Map<string, number[]>();
  other.forEach((o, i) => {
    const key = setKey(o, focalOf);
    const list = history.get(key);
    if (list) list.push(o.metrics); else history.set(key, [o.metrics]);
    const indices = historyIndices.get(key);
    if (indices) indices.push(i); else historyIndices.set(key, [i]);
  });
  const gone = new Map<string, FrameMetrics[]>();
  for (const d of deleted) {
    const key = setKey(d, focalOf);
    const list = gone.get(key);
    if (list) list.push(d.metrics); else gone.set(key, [d.metrics]);
  }
  const groups = new Map<string, number[]>();
  const keys = frames.map(f => setKey(f, focalOf));
  frames.forEach((_, i) => {
    const key = keys[i];
    const list = groups.get(key);
    if (list) list.push(i); else groups.set(key, [i]);
  });
  const verdicts = new Array<FrameVerdict>(frames.length);
  let reference: FrameReference | null = null;
  let mainSet: { frames: number[]; other: number[] } | null = null;
  let largest = 0;
  for (const [key, indices] of groups) {
    const ranked = rankFrames(indices.map(i => frames[i].metrics), history.get(key) ?? [], gone.get(key) ?? []);
    indices.forEach((frameIndex, k) => { verdicts[frameIndex] = ranked.verdicts[k]; });
    // The summary line describes the night's main set.
    if (indices.length > largest) {
      largest = indices.length;
      reference = ranked.reference;
      mainSet = { frames: indices, other: historyIndices.get(key) ?? [] };
    }
  }
  return { verdicts, reference, mainSet, keys };
}
